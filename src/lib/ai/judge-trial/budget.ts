export const DEFAULT_BUDGET_USD = 2;
export const MAX_BUDGET_USD = 15;

export interface Reservation {
  settle(actualUsd: number): void;
}

/** A hard cap: a call starts only when its worst case still fits beside
 *  what is spent and what is in flight. */
export class TrialBudget {
  private spent = 0;
  private held = 0;

  constructor(readonly capUsd: number) {
    if (!Number.isFinite(capUsd) || capUsd <= 0 || capUsd > MAX_BUDGET_USD) {
      throw new Error(`Budget must be above $0 and at most $${MAX_BUDGET_USD}`);
    }
  }

  get spentUsd(): number {
    return this.spent;
  }

  reserve(worstCaseUsd: number): Reservation | null {
    if (this.spent + this.held + worstCaseUsd > this.capUsd) return null;
    this.held += worstCaseUsd;
    let open = true;
    return {
      settle: (actualUsd) => {
        if (!open) return;
        open = false;
        this.held -= worstCaseUsd;
        this.spent += actualUsd;
      },
    };
  }
}
