import { describe, expect, it } from "vitest";
import { MICRO_USD_PER_USD, microUsdToDollars } from "./money";

describe("microUsdToDollars (#11 anti double-divide)", () => {
	it("divides a micro-USD amount exactly once", () => {
		expect(MICRO_USD_PER_USD).toBe(1_000_000);
		expect(microUsdToDollars(1_234_567)).toBe(1.234567);
	});

	it("maps whole-dollar and zero micro-USD values", () => {
		expect(microUsdToDollars(1_000_000)).toBe(1);
		expect(microUsdToDollars(0)).toBe(0);
		expect(microUsdToDollars(1)).toBe(0.000001);
	});

	it("collapses non-finite input to 0 so a missing payload renders as $0.00", () => {
		expect(microUsdToDollars(Number.NaN)).toBe(0);
		expect(microUsdToDollars(Number.POSITIVE_INFINITY)).toBe(0);
	});
});
