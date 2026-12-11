/**
 * Subscription state machine.
 *
 * Legal transitions are declared once, in one table. Anything not in the
 * table throws. This exists because "how did this subscription get from
 * canceled to active?" is otherwise unanswerable, and billing bugs are
 * frequently just illegal transitions nobody blocked.
 */

export type SubscriptionStatus =
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'canceled'
  | 'expired'
  | 'paused';

const TRANSITIONS: Record<SubscriptionStatus, readonly SubscriptionStatus[]> = {
  trialing: ['active', 'past_due', 'canceled', 'expired'],
  active: ['past_due', 'canceled', 'paused', 'expired'],
  past_due: ['active', 'canceled', 'expired'],
  canceled: ['expired'], // can still lapse at period end, cannot be revived
  paused: ['active', 'canceled', 'expired'],
  expired: [], // terminal
};

export class InvalidTransitionError extends Error {
  constructor(
    public readonly from: SubscriptionStatus,
    public readonly to: SubscriptionStatus,
  ) {
    super(`Illegal subscription transition: ${from} -> ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export function canTransition(from: SubscriptionStatus, to: SubscriptionStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: SubscriptionStatus, to: SubscriptionStatus): void {
  if (!canTransition(from, to)) {
    throw new InvalidTransitionError(from, to);
  }
}

/**
 * Statuses that grant access to paid features.
 *
 * `past_due` is included on purpose: cutting access the moment a card fails
 * churns customers who would have paid two days later. Dunning decides when
 * access is actually revoked (on transition to `expired`).
 */
export function grantsAccess(status: SubscriptionStatus): boolean {
  return status === 'active' || status === 'trialing' || status === 'past_due';
}

export function isTerminal(status: SubscriptionStatus): boolean {
  return status === 'expired';
}
