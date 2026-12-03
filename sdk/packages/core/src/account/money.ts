// Single source of truth for the micro-USD -> USD conversion used across the
// three clients. auth-server reports balances and per-usage costs in micro-USD
// (1e-6), the unit new-api persists. A display formatter must divide exactly
// once; funneling every conversion through this helper is what prevents the
// "double divide" bug the checklist #11 guards against.

export const MICRO_USD_PER_USD = 1_000_000;

/**
 * Convert a micro-USD amount (as returned by `/balance` and usage lines) to
 * plain USD. Non-finite input collapses to 0 so a missing/!number payload
 * renders as `$0.00` rather than `NaN`.
 */
export function microUsdToDollars(microUsd: number): number {
	if (!Number.isFinite(microUsd)) {
		return 0;
	}
	return microUsd / MICRO_USD_PER_USD;
}
