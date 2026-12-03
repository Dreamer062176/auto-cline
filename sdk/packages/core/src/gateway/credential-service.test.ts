import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	GatewayCredentialError,
	GatewayCredentialService,
	type GatewayCredentials,
	isAccountLogoutWorthyGatewayError,
	resolveGatewayUiState,
} from "./credential-service";

function envelope(data: unknown, status = 200): Response {
	return new Response(JSON.stringify({ success: true, data }), {
		status,
		headers: { "content-type": "application/json" },
	});
}

function failure(status: number, error: string): Response {
	return new Response(JSON.stringify({ success: false, error }), {
		status,
		headers: { "content-type": "application/json" },
	});
}

const ready = (overrides: Partial<GatewayCredentials> = {}): GatewayCredentials => ({
	bound: true,
	baseUrl: "http://gateway.test/v1",
	apiKey: "sk-aaa",
	state: "ready",
	remoteUserId: null,
	tokenId: 7,
	tokenName: "ac_x",
	username: "u",
	hasKey: true,
	version: 1,
	ownershipConfirmed: true,
	observedStatus: 1,
	observedAt: null,
	migrationNote: null,
	configured: true,
	...overrides,
});

function makeService(fetchImpl: typeof fetch, overrides = {}) {
	return new GatewayCredentialService({
		apiBaseUrl: "http://auth.test",
		getAuthToken: async () => "jwt-1",
		fetchImpl,
		...overrides,
	});
}

type FetchCall = [URL | string, RequestInit | undefined];
function callsOf(mock: { mock: { calls: unknown[][] } }): FetchCall[] {
	return mock.mock.calls as unknown as FetchCall[];
}

describe("GatewayCredentialService", () => {
	beforeEach(() => {
		vi.restoreAllMocks();
	});

	it("parses the ready envelope and dedupes concurrent + cached reads", async () => {
		const fetchImpl = vi.fn(async () => envelope(ready()));
		const svc = makeService(fetchImpl as unknown as typeof fetch);

		const [a, b] = await Promise.all([svc.getCredentials(), svc.getCredentials()]);
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		expect(a.apiKey).toBe("sk-aaa");
		expect(b).toBe(a);

		// Fresh cache: still one request; forceRefresh refetches.
		await svc.getCredentials();
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		await svc.getCredentials({ forceRefresh: true });
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		const url = new URL(String(callsOf(fetchImpl)[0][0]));
		expect(url.pathname).toBe("/api/v1/gateway/credentials");
		expect(url.hostname).toBe("auth.test");
	});

	it("passes through bound:false state fields and maps ui states", async () => {
		const fetchImpl = vi.fn(async () =>
			envelope(
				ready({
					bound: false,
					baseUrl: null,
					apiKey: null,
					state: "provisioning",
					hasKey: false,
					version: 0,
				}),
			),
		);
		const svc = makeService(fetchImpl as unknown as typeof fetch);
		const creds = await svc.getCredentials();
		expect(creds.bound).toBe(false);
		expect(resolveGatewayUiState(creds)).toBe("activating");
		expect(resolveGatewayUiState(ready())).toBe("ready");
		expect(
			resolveGatewayUiState(
				ready({ bound: false, state: "migration_required" }),
			),
		).toBe("migration_required");
		expect(
			resolveGatewayUiState(ready({ bound: false, state: "ready", hasKey: false })),
		).toBe("key_missing");
		expect(
			resolveGatewayUiState(ready({ bound: false, configured: false })),
		).toBe("not_configured");
	});

	it("maps server error codes to stable client codes", async () => {
		const cases: Array<[Response, string, string]> = [
			[failure(401, "invalid_token"), "auth_required", "invalid_token"],
			[failure(409, "gateway_user_disabled"), "user_disabled", "gateway_user_disabled"],
			[failure(409, "model_key_not_bound"), "key_missing", "model_key_not_bound"],
			[failure(503, "gateway_not_configured"), "not_configured", "gateway_not_configured"],
		];
		for (const [resp, code, serverCode] of cases) {
			const svc = makeService(vi.fn(async () => resp) as unknown as typeof fetch);
			await expect(svc.getCredentials()).rejects.toMatchObject({
				name: "GatewayCredentialError",
				code,
				serverCode,
			});
		}
		const down = makeService(
			vi.fn(async () => {
				throw new TypeError("connection refused");
			}) as unknown as typeof fetch,
		);
		await expect(down.getCredentials()).rejects.toBeInstanceOf(GatewayCredentialError);
		await expect(down.getCredentials()).rejects.toMatchObject({ code: "unavailable" });
	});

	it("broadcasts version changes and clears the model cache on rotation", async () => {
		const versions = [1, 1, 2];
		let calls = 0;
		const fetchImpl = vi.fn(async (input: unknown) => {
			const path = new URL(String(input)).pathname;
			if (path === "/api/v1/gateway/models") {
				return envelope({ models: [{ id: "m1", name: "M1" }] });
			}
			const version = versions[Math.min(calls++, versions.length - 1)];
			return envelope(ready({ version, apiKey: `sk-v${version}` }));
		});
		const svc = makeService(fetchImpl as unknown as typeof fetch);
		const listener = vi.fn();
		svc.onVersionChanged(listener);

		expect((await svc.getCredentials()).apiKey).toBe("sk-v1");
		await svc.fetchModels();
		expect((await svc.getCredentials({ forceRefresh: true })).apiKey).toBe("sk-v1");
		expect(listener).not.toHaveBeenCalled();

		expect((await svc.getCredentials({ forceRefresh: true })).apiKey).toBe("sk-v2");
		expect(listener).toHaveBeenCalledWith({ previousVersion: 1, version: 2 });
		// Model cache was cleared by the rotation, so this refetches.
		expect(await svc.fetchModels()).toEqual([{ id: "m1", name: "M1" }]);
		const modelCalls = callsOf(fetchImpl).filter(
			(c) => new URL(String(c[0])).pathname === "/api/v1/gateway/models",
		);
		expect(modelCalls).toHaveLength(2);
	});

	it("discards in-flight responses after invalidate (account switch guard)", async () => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let first = true;
		const fetchImpl = vi.fn(async () => {
			if (first) {
				first = false;
				await gate;
				return envelope(ready({ apiKey: "sk-old-account" }));
			}
			return envelope(ready({ apiKey: "sk-new-account" }));
		});
		const svc = makeService(fetchImpl as unknown as typeof fetch);
		const stale = svc.getCredentials();
		svc.invalidate();
		release();
		await expect(stale).rejects.toMatchObject({ code: "request_failed" });
		// The discarded payload must not populate the cache.
		const after = await svc.getCredentials({ forceRefresh: true });
		expect(after.apiKey).toBe("sk-new-account");
	});

	it("maps the allow-list fetch to the tri-state (checklist item 7)", async () => {
		// ok: a non-empty list.
		const okSvc = makeService(
			vi.fn(async () => envelope({ models: [{ id: "m1", name: "M1" }] })) as unknown as typeof fetch,
		);
		expect(await okSvc.fetchModelAllowList()).toEqual({
			status: "ok",
			models: [{ id: "m1", name: "M1" }],
		});

		// models_empty: a successful but empty read.
		const emptySvc = makeService(
			vi.fn(async () => envelope({ models: [] })) as unknown as typeof fetch,
		);
		expect(await emptySvc.fetchModelAllowList()).toEqual({
			status: "models_empty",
			models: [],
		});

		// models_unavailable: not logged in / not configured / disabled / no key.
		for (const resp of [
			failure(401, "invalid_token"),
			failure(503, "gateway_not_configured"),
			failure(409, "gateway_user_disabled"),
			failure(409, "model_key_not_bound"),
		]) {
			const svc = makeService(vi.fn(async () => resp) as unknown as typeof fetch);
			expect(await svc.fetchModelAllowList()).toEqual({
				status: "models_unavailable",
				models: [],
			});
		}

		// models_failed: a transient transport error (never blanks the picker).
		const failedSvc = makeService(
			vi.fn(async () => {
				throw new TypeError("connection refused");
			}) as unknown as typeof fetch,
		);
		expect(await failedSvc.fetchModelAllowList()).toEqual({
			status: "models_failed",
			models: [],
		});
	});

	it("pollUntilReady only polls the activating state and stops on terminal states", async () => {
		const fetchImpl = vi.fn(async () =>
			envelope(
				ready({
					bound: false,
					apiKey: null,
					baseUrl: null,
					state: "migration_required",
					hasKey: false,
				}),
			),
		);
		const svc = makeService(fetchImpl as unknown as typeof fetch);
		const creds = await svc.pollUntilReady({ intervalMs: 1, maxAttempts: 5 });
		expect(creds.state).toBe("migration_required");
		// No polling loop: exactly one request.
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	it("only auth_required is logout-worthy; the rest re-resolve (checklist 9)", () => {
		expect(
			isAccountLogoutWorthyGatewayError(
				new GatewayCredentialError("auth_required", 401),
			),
		).toBe(true);
		for (const code of [
			"user_disabled",
			"key_missing",
			"not_configured",
			"unavailable",
			"upstream_error",
			"request_failed",
		] as const) {
			expect(
				isAccountLogoutWorthyGatewayError(new GatewayCredentialError(code, 500)),
			).toBe(false);
		}
		// Non-gateway errors never authorize a logout through this predicate.
		expect(isAccountLogoutWorthyGatewayError(new Error("model 401"))).toBe(false);
	});

	it("postLogout is best effort and never throws", async () => {
		const okFetch = vi.fn(async () => envelope(null));
		const svc = makeService(okFetch as unknown as typeof fetch);
		expect(await svc.postLogout()).toBe(true);
		expect(new URL(String(callsOf(okFetch)[0][0])).pathname).toBe(
			"/api/v1/auth/logout",
		);
		expect(callsOf(okFetch)[0][1]?.method).toBe("POST");

		const failing = makeService(
			vi.fn(async () => {
				throw new TypeError("offline");
			}) as unknown as typeof fetch,
		);
		expect(await failing.postLogout()).toBe(false);
	});
});
