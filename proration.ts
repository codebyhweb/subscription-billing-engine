/**
 * Proration.
 *
 * The single most bug-prone part of any billing system. Changing a plan
 * mid-cycle means the customer has already paid for part of a period they
 * will not use, and must be charged for the remainder of a period they will.
 *
 * Policy implemented here (documented, not inferred):
 *   - Credit the unused fraction of the current period on the old plan.
 *   - Charge the remaining fraction of the current period on the new plan.
 *   - The net difference is what the customer owes now (or is credited).
 *
 * Rounding: each side is rounded independently to the whole minor unit, then
 * netted. Rounding the net instead can produce a one-cent discrepancy between
 * the invoice line items and the total, which customers do notice.
 */

import { allocate, subtract, add, money, type Money } from './money.js';

export interface ProrationInput {
  oldPlanAmount: Money;
  newPlanAmount: Money;
  periodStart: Date;
  periodEnd: Date;
  changedAt: Date;
}

export interface ProrationResult {
  /** What the customer is owed for unused time on the old plan. */
  unusedCredit: Money;
  /** What they owe for the remainder of the period on the new plan. */
  newPlanCharge: Money;
  /** Charge minus credit. Negative means the customer is owed money. */
  net: Money;
  /** Fraction of the period remaining, 0..1. */
  remainingFraction: number;
}

export function calculateProration(input: ProrationInput): ProrationResult {
  const { oldPlanAmount, newPlanAmount, periodStart, periodEnd, changedAt } = input;

  if (oldPlanAmount.currency !== newPlanAmount.currency) {
    throw new Error('Cannot prorate between different currencies');
  }

  const totalMs = periodEnd.getTime() - periodStart.getTime();

  if (totalMs <= 0) {
    throw new Error('Period end must be after period start');
  }

  const elapsedMs = changedAt.getTime() - periodStart.getTime();

  if (elapsedMs < 0 || elapsedMs > totalMs) {
    throw new Error('Change date must fall within the billing period');
  }

  // Remaining fraction of the period, as exact integer arithmetic.
  const remainingMs = totalMs - elapsedMs;

  const unusedCredit = allocate(oldPlanAmount, remainingMs, totalMs);
  const newPlanCharge = allocate(newPlanAmount, remainingMs, totalMs);
  const net = subtract(newPlanCharge, unusedCredit);

  return {
    unusedCredit,
    newPlanCharge,
    net,
    remainingFraction: remainingMs / totalMs,
  };
}

/**
 * Proration for a seat change on the same plan.
 *
 * Adding a seat mid-period charges the prorated price of that seat for the
 * remaining time. Removing a seat credits it.
 */
export function prorateSeatChange(
  pricePerSeat: Money,
  periodStart: Date,
  periodEnd: Date,
  changedAt: Date,
  seatDelta: number,
): Money {
  const totalMs = periodEnd.getTime() - periodStart.getTime();
  const remainingMs = Math.max(0, periodEnd.getTime() - changedAt.getTime());

  if (totalMs <= 0) {
    throw new Error('Period end must be after period start');
  }

  const perSeat = allocate(pricePerSeat, remainingMs, totalMs);
  return money(perSeat.amount * seatDelta, pricePerSeat.currency);
}
