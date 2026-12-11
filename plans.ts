/**
 * Plans and intervals.
 *
 * A plan is immutable configuration. Changing a plan means creating a new
 * one, because existing subscriptions must keep the price they agreed to —
 * silently raising the price of live subscriptions is how you lose customers
 * and, depending on jurisdiction, get fined.
 */

import type { Money } from './money.js';

export type Interval = 'day' | 'month' | 'year';

export interface Plan {
  id: string;
  name: string;
  price: Money;
  interval: Interval;
  /** Number of intervals between charges. 1 = monthly, 3 = quarterly. */
  intervalCount: number;
  /** Optional cap on seats. null = unlimited. */
  maxSeats: number | null;
}

export interface PlanCatalog {
  get(planId: string): Plan;
  has(planId: string): boolean;
  all(): readonly Plan[];
}

export class InMemoryPlanCatalog implements PlanCatalog {
  private readonly plans = new Map<string, Plan>();

  constructor(plans: readonly Plan[] = []) {
    for (const plan of plans) {
      this.plans.set(plan.id, plan);
    }
  }

  get(planId: string): Plan {
    const plan = this.plans.get(planId);
    if (!plan) {
      throw new Error(`Unknown plan: ${planId}`);
    }
    return plan;
  }

  has(planId: string): boolean {
    return this.plans.has(planId);
  }

  all(): readonly Plan[] {
    return [...this.plans.values()];
  }

  /** Test/seed helper. */
  add(plan: Plan): void {
    this.plans.set(plan.id, plan);
  }
}
