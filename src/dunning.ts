/**
 * Dunning — what happens when a payment fails.
 *
 * Policy (explicit, because it is a business decision, not a technical one):
 *   attempt 1 fails -> immediately transition to past_due, keep access
 *   retry after 1 day, then 3 days, then 7 days
 *   after the final failure -> expire the subscription and revoke access
 *
 * Retrying too aggressively gets you flagged by card networks. Retrying once
 * and giving up churns customers whose card simply expired.
 */

export interface DunningConfig {
  /** Days to wait before each retry. Length = number of retries. */
  retryScheduleDays: readonly number[];
}

export const DEFAULT_DUNNING: DunningConfig = {
  retryScheduleDays: [1, 3, 7],
};

export type DunningAction =
  | { action: 'retry'; afterDays: number; attempt: number }
  | { action: 'expire'; attempt: number };

export class DunningPolicy {
  constructor(private readonly config: DunningConfig = DEFAULT_DUNNING) {}

  /**
   * Given how many payment attempts have already failed (0-based index of
   * the failure that just occurred), decide what to do next.
   */
  nextAction(failedAttempts: number): DunningAction {
    if (failedAttempts < 1) {
      throw new Error('failedAttempts must be at least 1');
    }

    const delay = this.config.retryScheduleDays[failedAttempts - 1];

    if (delay === undefined) {
      return { action: 'expire', attempt: failedAttempts };
    }

    return { action: 'retry', afterDays: delay, attempt: failedAttempts };
  }

  totalAttempts(): number {
    return this.config.retryScheduleDays.length + 1;
  }
}
