import { describe, expect, it } from "vitest";
import type { GatewayCredentials } from "@cline/core";
import { describeGatewayState } from "./gateway-service";

function creds(overrides: Partial<GatewayCredentials> = {}): GatewayCredentials {
	return {
		bound: false,
		baseUrl: null,
		apiKey: null,
		state: "unprovisioned",
		remoteUserId: null,
		tokenId: null,
		tokenName: null,
		username: null,
		hasKey: false,
		version: 0,
		ownershipConfirmed: false,
		observedStatus: null,
		observedAt: null,
		migrationNote: null,
		configured: true,
		...overrides,
	};
}

describe("describeGatewayState (#8 shared UI state enum)", () => {
	it("maps a bound wallet to ready with no notice", () => {
		const { state, message } = describeGatewayState(
			creds({ bound: true, apiKey: "sk-1", baseUrl: "https://gw/v1" }),
		);
		expect(state).toBe("ready");
		expect(message).toBe("");
	});

	it("maps the not-ready branches to their distinct states", () => {
		expect(describeGatewayState(creds({ state: "provisioning" })).state).toBe(
			"activating",
		);
		expect(
			describeGatewayState(creds({ state: "migration_required" })).state,
		).toBe("migration_required");
		expect(
			describeGatewayState(creds({ state: "waiting_verification" })).state,
		).toBe("waiting_verification");
		expect(
			describeGatewayState(
				creds({ state: "ready", hasKey: false, configured: true }),
			).state,
		).toBe("key_missing");
		expect(
			describeGatewayState(
				creds({ state: "ready", hasKey: true, configured: true }),
			).state,
		).toBe("disabled");
		expect(
			describeGatewayState(creds({ configured: false })).state,
		).toBe("not_configured");
	});

	it("treats a missing credential result as unprovisioned", () => {
		expect(describeGatewayState(undefined).state).toBe("unprovisioned");
	});

	it("gives every non-ready state a non-empty message", () => {
		const cases: Array<Partial<GatewayCredentials>> = [
			{ state: "provisioning" },
			{ state: "migration_required" },
			{ state: "waiting_verification" },
			{ state: "ready", hasKey: false, configured: true },
			{ state: "ready", hasKey: true, configured: true },
			{ configured: false },
		];
		for (const c of cases) {
			expect(describeGatewayState(creds(c)).message.length).toBeGreaterThan(
				0,
			);
		}
	});
});
