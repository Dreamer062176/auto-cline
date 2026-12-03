/**
 * Shared gateway credential service (auth-server per-key wallet contract).
 *
 * One implementation for VS Code, CLI, and desktop:
 * - exchanges the account JWT for the user's personal model credentials via
 *   `GET /api/v1/gateway/credentials` (envelope { success, data });
 * - deduplicates concurrent fetches and caches per account/server;
 * - detects `version` changes (admin rotated the key) and notifies hosts so
 *   they can reset provider config and model-catalog caches;
 * - maps server error codes to stable client codes with user-facing copy;
 * - guards against stale async writes after logout/account switch.
 *
 * The account JWT must only travel to the auth-server; the returned `apiKey`
 * must only travel to the model gateway at the returned `baseUrl`.
 */

const DEFAULT_TIMEOUT_MS = 15_000;
/** Matches the server-side GATEWAY_OBSERVE_TTL_MS freshness window. */
const DEFAULT_CACHE_TTL_MS = 15_000;

export interface GatewayBindingState {
	/** Server binding state: unprovisioned | provisioning | ready |
	 * migration_required | waiting_verification */
	state: string;
	remoteUserId: number | null;
	tokenId: number | null;
	tokenName: string | null;
	username: string | null;
	hasKey: boolean;
	version: number;
	ownershipConfirmed: boolean;
	observedStatus: number | null;
	observedAt: string | null;
	migrationNote: string | null;
	configured: boolean;
}

export interface GatewayCredentials extends GatewayBindingState {
	bound: boolean;
	baseUrl: string | null;
	apiKey: string | null;
}

export interface GatewayModelEntry {
	id: string;
	name: string;
}

/**
 * Tri-state outcome for the personal model allow-list (checklist item 7).
 * Only `ok` carries an authoritative set; every other status must be treated
 * as "do not gate the picker" so a transient gateway error or an
 * not-yet-provisioned account never blanks the model list.
 * - `ok`: successfully fetched a non-empty allow-list.
 * - `models_empty`: succeeded but the account has no bound models yet.
 * - `models_failed`: a transient error (network/timeout/upstream) occurred.
 * - `models_unavailable`: the account cannot have models yet (not logged in,
 *   not configured, disabled, or key not provisioned).
 */
export type GatewayModelAllowListStatus =
	| "ok"
	| "models_empty"
	| "models_failed"
	| "models_unavailable";

export interface GatewayModelAllowList {
	status: GatewayModelAllowListStatus;
	models: GatewayModelEntry[];
}

/** Coarse UI state consumed by all three clients (checklist item 8). */
export type GatewayUiState =
	| "ready"
	| "activating"
	| "migration_required"
	| "waiting_verification"
	| "key_missing"
	| "not_configured"
	| "disabled"
	| "unprovisioned";

export function resolveGatewayUiState(
	creds: GatewayCredentials | null,
): GatewayUiState {
	if (!creds) return "unprovisioned";
	if (creds.bound && creds.apiKey && creds.baseUrl) return "ready";
	if (creds.configured === false) return "not_configured";
	switch (creds.state) {
		case "provisioning":
			return "activating";
		case "migration_required":
			return "migration_required";
		case "waiting_verification":
			return "waiting_verification";
		case "ready":
			// ready binding without a usable key: admin removed/never sealed it
			return creds.hasKey ? "disabled" : "key_missing";
		default:
			return "unprovisioned";
	}
}

export type GatewayCredentialErrorCode =
	/** Account JWT missing/expired: only then may the host trigger a re-login. */
	| "auth_required"
	/** Admin disabled this user (server 409 gateway_user_disabled). */
	| "user_disabled"
	/** Wallet exists but has no key to serve (409 model_key_not_bound). */
	| "key_missing"
	/** Server-side gateway not configured (503 gateway_not_configured...). */
	| "not_configured"
	/** Upstream new-api unreachable/timeout (503 gateway_unavailable). */
	| "unavailable"
	/** Upstream rejected the admin call (502 gateway_admin_denied...). */
	| "upstream_error"
	/** Anything else (409 mismatches, malformed responses, network errors). */
	| "request_failed";

const USER_MESSAGES: Record<GatewayCredentialErrorCode, string> = {
	auth_required: "账户登录已失效，请重新登录。",
	user_disabled: "账号已被管理员停用，请联系管理员。",
	key_missing: "个人密钥尚未就绪，请联系管理员完成开通。",
	not_configured: "服务端尚未配置模型网关，请联系管理员。",
	unavailable: "模型网关暂时不可用，请稍后重试。",
	upstream_error: "网关处理失败，需要管理员在后台检查。",
	request_failed: "获取模型凭据失败，请稍后重试或联系管理员。",
};

/** Server codes carried in the error envelope (`{ success:false, error }`). */
const SERVER_ERROR_CODES: Record<string, GatewayCredentialErrorCode> = {
	invalid_token: "auth_required",
	unauthorized: "auth_required",
	gateway_user_disabled: "user_disabled",
	model_key_not_bound: "key_missing",
	gateway_key_missing: "key_missing",
	gateway_not_configured: "not_configured",
	gateway_url_invalid: "not_configured",
	gateway_unavailable: "unavailable",
	gateway_admin_denied: "upstream_error",
	gateway_invalid_response: "upstream_error",
	verification_required: "request_failed",
	gateway_operation_in_progress: "request_failed",
};

export class GatewayCredentialError extends Error {
	readonly code: GatewayCredentialErrorCode;
	readonly serverCode?: string;
	readonly status: number;

	constructor(
		code: GatewayCredentialErrorCode,
		status: number,
		serverCode?: string,
	) {
		super(USER_MESSAGES[code]);
		this.name = "GatewayCredentialError";
		this.code = code;
		this.status = status;
		this.serverCode = serverCode;
	}
}

/**
 * Whether a gateway error means the ACCOUNT login is invalid and the host may
 * sign the user out. Only `auth_required` (the JWT is missing/expired) qualifies;
 * every other code (disabled, key missing, not configured, transient) is a
 * wallet/admin condition that must leave the login intact and only re-resolve
 * credentials. Hosts reuse this single predicate instead of duplicating the
 * table (checklist item 9).
 */
export function isAccountLogoutWorthyGatewayError(error: unknown): boolean {
	return error instanceof GatewayCredentialError && error.code === "auth_required";
}

export interface GatewayCredentialServiceOptions {
	/** Auth-server base URL (account API). Never a model host. */
	apiBaseUrl: string;
	/** Current account JWT; hosts own refresh, this service never renews it. */
	getAuthToken: () => Promise<string | undefined | null>;
	/** Identifies the current account for cache isolation; a change (or
	 * undefined) forces a fresh fetch and drops stale async results. */
	getAccountId?: () => Promise<string | undefined | null> | string | undefined | null;
	fetchImpl?: typeof fetch;
	requestTimeoutMs?: number;
	cacheTtlMs?: number;
}

interface CachedCredentials {
	accountId: string | undefined;
	result: GatewayCredentials;
	fetchedAt: number;
}

export type GatewayVersionListener = (input: {
	previousVersion: number;
	version: number;
}) => void;

export class GatewayCredentialService {
	private readonly apiBaseUrl: string;
	private readonly getAuthTokenFn: GatewayCredentialServiceOptions["getAuthToken"];
	private readonly getAccountIdFn: GatewayCredentialServiceOptions["getAccountId"];
	private readonly fetchImpl: typeof fetch;
	private readonly requestTimeoutMs: number;
	private readonly cacheTtlMs: number;

	private cached: CachedCredentials | undefined;
	private cachedModels:
		| { accountId: string | undefined; models: GatewayModelEntry[]; version: number }
		| undefined;
	private inFlight:
		| {
				accountId: string | undefined;
				generation: number;
				promise: Promise<GatewayCredentials>;
		  }
		| undefined;
	private lastVersion: number | undefined;
	private generation = 0;
	private readonly versionListeners = new Set<GatewayVersionListener>();

	constructor(options: GatewayCredentialServiceOptions) {
		const apiBaseUrl = options.apiBaseUrl.trim().replace(/\/$/, "");
		if (!apiBaseUrl) {
			throw new Error("apiBaseUrl is required");
		}
		this.apiBaseUrl = apiBaseUrl;
		this.getAuthTokenFn = options.getAuthToken;
		this.getAccountIdFn = options.getAccountId;
		this.fetchImpl = options.fetchImpl ?? fetch;
		this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;
		this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
	}

	/** Fires when a fetch reports a different wallet `version` (key rotated). */
	onVersionChanged(listener: GatewayVersionListener): () => void {
		this.versionListeners.add(listener);
		return () => this.versionListeners.delete(listener);
	}

	/**
	 * Clears cached credentials/models so the next call refetches. Hosts must
	 * call this on login, logout, and account switch; an in-flight response
	 * started before invalidation is discarded, never written back.
	 */
	invalidate(): void {
		this.generation += 1;
		this.cached = undefined;
		this.cachedModels = undefined;
		this.inFlight = undefined;
		this.lastVersion = undefined;
	}

	async getCredentials(
		options?: { forceRefresh?: boolean },
	): Promise<GatewayCredentials> {
		// Capture synchronously, before any await, so an invalidate() that
		// lands while the call is suspended still invalidates this request.
		const generation = this.generation;
		const accountId = await this.resolveAccountId();
		if (this.generation !== generation) {
			throw new GatewayCredentialError("request_failed", 0);
		}
		const fresh =
			this.cached &&
			!options?.forceRefresh &&
			this.cached.accountId === accountId &&
			Date.now() - this.cached.fetchedAt < this.cacheTtlMs;
		if (fresh) return this.cached!.result;
		// Merge concurrent callers onto one request only when account & generation match.
		if (
			!options?.forceRefresh &&
			this.inFlight &&
			this.inFlight.accountId === accountId &&
			this.inFlight.generation === generation
		) {
			return this.inFlight.promise;
		}
		const request = (async (): Promise<GatewayCredentials> => {
			const result = await this.request<GatewayCredentials>(
				"/api/v1/gateway/credentials",
			);
			if (this.generation !== generation) {
				// Account switched/signed out mid-flight: drop the payload without
				// throwing a logout-worthy auth_required error.
				throw new GatewayCredentialError("request_failed", 0);
			}
			this.cached = { accountId, result, fetchedAt: Date.now() };
			const previousVersion = this.lastVersion;
			this.lastVersion = result.version;
			if (previousVersion !== undefined && result.version !== previousVersion) {
				this.cachedModels = undefined;
				for (const listener of [...this.versionListeners]) {
					try {
						listener({ previousVersion, version: result.version });
					} catch {
						// Listener errors must never break credential resolution or skip other listeners.
					}
				}
			}
			return result;
		})().finally(() => {
			if (this.inFlight?.promise === request) this.inFlight = undefined;
		});
		this.inFlight = { accountId, generation, promise: request };
		return request;
	}

	/** Personal model allow-list; the inner field is `models` (see README). */
	async fetchModels(
		options?: { forceRefresh?: boolean },
	): Promise<GatewayModelEntry[]> {
		const generation = this.generation;
		const accountId = await this.resolveAccountId();
		if (this.generation !== generation) {
			throw new GatewayCredentialError("request_failed", 0);
		}
		if (
			this.cachedModels &&
			!options?.forceRefresh &&
			this.cachedModels.accountId === accountId
		) {
			return this.cachedModels.models;
		}
		const data = await this.request<{ models?: GatewayModelEntry[] }>(
			"/api/v1/gateway/models",
		);
		const models = Array.isArray(data?.models) ? data.models : [];
		// Only cache successful non-empty reads if no invalidation occurred mid-flight.
		if (models.length > 0 && this.generation === generation) {
			this.cachedModels = { accountId, models, version: this.lastVersion ?? 0 };
		}
		return models;
	}

	/**
	 * Personal model allow-list with the tri-state the pickers consume.
	 * A non-`ok` status tells callers to leave the built-in catalog ungated
	 * rather than showing an empty or stale list (checklist item 7).
	 */
	async fetchModelAllowList(options?: {
		forceRefresh?: boolean;
	}): Promise<GatewayModelAllowList> {
		try {
			const models = await this.fetchModels(options);
			return { status: models.length > 0 ? "ok" : "models_empty", models };
		} catch (error) {
			if (
				error instanceof GatewayCredentialError &&
				(error.code === "auth_required" ||
					error.code === "not_configured" ||
					error.code === "user_disabled" ||
					error.code === "key_missing")
			) {
				return { status: "models_unavailable", models: [] };
			}
			return { status: "models_failed", models: [] };
		}
	}

	/**
	 * Soft binding-status read (admin-facing details). Failures never throw so
	 * account pages can still render with cached state.
	 */
	async refreshStatus(): Promise<GatewayBindingState | null> {
		try {
			return await this.request<GatewayBindingState>("/api/v1/gateway/status");
		} catch {
			return null;
		}
	}

	/**
	 * Bounded wait for provisioning to finish (checklist item 8): only the
	 * recoverable `activating` state polls; other unbound states return
	 * immediately so the UI shows the admin-handoff notice instead.
	 */
	async pollUntilReady(input?: {
		intervalMs?: number;
		maxAttempts?: number;
		signal?: AbortSignal;
		onState?: (state: GatewayUiState) => void;
	}): Promise<GatewayCredentials> {
		const intervalMs = input?.intervalMs ?? 5_000;
		const maxAttempts = input?.maxAttempts ?? 24;
		let last: GatewayCredentials | undefined;
		for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
			if (input?.signal?.aborted) break;
			last = await this.getCredentials({ forceRefresh: true });
			const ui = resolveGatewayUiState(last);
			input?.onState?.(ui);
			if (ui !== "activating") return last;
			if (input?.signal?.aborted) return last;
			await new Promise<void>((resolve) => {
				const timer = setTimeout(resolve, intervalMs);
				input?.signal?.addEventListener(
					"abort",
					() => {
						clearTimeout(timer);
						resolve();
					},
					{ once: true },
				);
			});
			if (input?.signal?.aborted) return last;
		}
		if (!last) throw new GatewayCredentialError("request_failed", 0);
		return last;
	}

	/**
	 * Best-effort server-side session revocation for sign-out. Network failures
	 * never block the local logout (the caller cleans up either way).
	 */
	async postLogout(): Promise<boolean> {
		try {
			const token = await this.getAuthTokenFn();
			if (!token) return false;
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), 3_000);
			try {
				await this.fetchImpl(
					new URL("/api/v1/auth/logout", this.apiBaseUrl),
					{
						method: "POST",
						headers: { Authorization: `Bearer ${token}` },
						signal: controller.signal,
					},
				);
				return true;
			} finally {
				clearTimeout(timer);
			}
		} catch {
			return false;
		}
	}

	private async resolveAccountId(): Promise<string | undefined> {
		if (!this.getAccountIdFn) return undefined;
		const id = await this.getAccountIdFn();
		return id ?? undefined;
	}

	private async request<T>(endpoint: string): Promise<T> {
		const token = await this.getAuthTokenFn();
		if (!token) {
			throw new GatewayCredentialError("auth_required", 401);
		}
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
		let response: Response;
		try {
			response = await this.fetchImpl(new URL(endpoint, this.apiBaseUrl), {
				method: "GET",
				headers: {
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
				},
				signal: controller.signal,
			});
		} catch {
			// Transport-level failure is transient, not an auth signal.
			throw new GatewayCredentialError("unavailable", 0);
		} finally {
			clearTimeout(timer);
		}

		let parsed: unknown;
		try {
			parsed = await response.json();
		} catch {
			parsed = undefined;
		}
		const envelope = (parsed ?? {}) as {
			success?: boolean;
			error?: unknown;
			message?: unknown;
			data?: T;
		};
		const serverCode =
			typeof envelope.error === "string" && envelope.error.trim()
				? envelope.error
				: undefined;

		if (response.status === 401) {
			throw new GatewayCredentialError("auth_required", 401, serverCode);
		}
		if (!response.ok || envelope.success === false) {
			const mapped = serverCode ? SERVER_ERROR_CODES[serverCode] : undefined;
			let fallback: GatewayCredentialErrorCode;
			if (response.status === 403) fallback = "user_disabled";
			else if (response.status === 409) fallback = "request_failed";
			else if (response.status === 503) fallback = "unavailable";
			else if (response.status === 502) fallback = "upstream_error";
			else if (response.status >= 500) fallback = "unavailable";
			else fallback = "request_failed";
			throw new GatewayCredentialError(
				mapped ?? fallback,
				response.status,
				serverCode,
			);
		}
		if (envelope.data === undefined || envelope.data === null) {
			throw new GatewayCredentialError("request_failed", response.status);
		}
		return envelope.data;
	}
}
