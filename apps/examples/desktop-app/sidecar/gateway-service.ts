// Bridge between the desktop sidecar's auth/storage layer and the shared
// GatewayCredentialService (auth-server per-key wallet contract).
//
// The account JWT only ever goes to the auth-server; the gateway credentials
// (model sk- + baseUrl) are injected into the "cline" provider entry of
// providers.json, which is the single source the model call chain reads
// (registry getApiKey / resolveProviderApiKey only accept settings.apiKey).

import {
	GatewayCredentialService,
	type GatewayCredentials,
	type GatewayUiState,
	ProviderSettingsManager,
	resolveGatewayUiState,
	setClineModelAllowListResolver,
	setGatewayModelKeyRefreshHandler,
} from "@cline/core";
import {
	getClineAccountId,
	getClineApiBaseUrl,
	resolveFreshClineAuthToken,
} from "./cline-auth";

// Coarse UI state -> user-facing copy. Shared by every desktop surface that has
// to explain why a model request cannot proceed yet (checklist #8). Only
// `ready` means the session should fire; everything else is surfaced as status.
const GATEWAY_UI_MESSAGES: Record<GatewayUiState, string> = {
	ready: "",
	activating: "模型开通处理中，通常几分钟内完成；长时间未就绪请联系管理员。",
	migration_required:
		"账号需要从旧凭据迁移，请联系管理员完成迁移后重试。",
	waiting_verification: "账号尚未完成验证，请先完成验证或联系管理员。",
	key_missing: "个人密钥尚未就绪，请联系管理员完成开通。",
	not_configured: "服务端尚未配置模型网关，请联系管理员。",
	disabled: "账号已被管理员停用，请联系管理员。",
	unprovisioned: "模型服务尚未开通，请联系管理员完成开通。",
};

/**
 * Map resolved gateway credentials to the shared UI state and its copy. Callers
 * consume only the enum (never raw server fields) so the three clients stay in
 * sync (checklist #8).
 */
export function describeGatewayState(credentials: GatewayCredentials | undefined): {
	state: GatewayUiState;
	message: string;
} {
	const state = resolveGatewayUiState(credentials ?? null);
	return { state, message: GATEWAY_UI_MESSAGES[state] };
}

let service: GatewayCredentialService | undefined;
let serviceBaseUrl: string | undefined;

function getGatewayCredentialService(): GatewayCredentialService {
	const apiBaseUrl = getClineApiBaseUrl();
	// The account server address can change at runtime (per-provider baseUrl
	// override, env reload); rebuild instead of serving a stale host.
	if (!service || serviceBaseUrl !== apiBaseUrl) {
		service = new GatewayCredentialService({
			apiBaseUrl,
			// cline-auth is only touched inside these callbacks, so the
			// cline-auth <-> gateway-service import cycle never evaluates at
			// module load.
			getAuthToken: async () =>
				await resolveFreshClineAuthToken(new ProviderSettingsManager()),
			getAccountId: () => getClineAccountId(),
		});
		serviceBaseUrl = apiBaseUrl;
	}
	return service;
}

/**
 * Clear any persisted model gateway apiKey/baseUrl from providers.json["cline"]
 * while preserving the account auth record (or no-op if already absent).
 */
export function clearStoredGatewayCredentials(
	manager = new ProviderSettingsManager(),
): void {
	const existing = manager.getProviderSettings("cline");
	if (!existing || (!existing.apiKey && !existing.baseUrl)) return;
	manager.saveProviderSettings(
		{
			...existing,
			provider: "cline",
			apiKey: undefined,
			baseUrl: undefined,
		},
		{ tokenSource: "oauth" },
	);
}

/**
 * Drop cached gateway credentials/models. Must run before any local credential
 * cleanup on logout and right after a successful sign-in so the previous
 * account's sk- can never be replayed (checklist #6 防串号).
 */
export function invalidateGatewayCredentials(options?: {
	clearStored?: boolean;
	manager?: ProviderSettingsManager;
}): void {
	service?.invalidate();
	if (options?.clearStored) {
		clearStoredGatewayCredentials(options.manager);
	}
}

// Model allow-list gate (checklist #7): core filters the cline / cline-pass
// picker against the ids this account's key can actually request. The status is
// forwarded verbatim so a non-ok outcome (empty/failed/unavailable) leaves the
// built-in catalog untouched instead of blanking the picker. The resolver reads
// the current singleton lazily so a rebuild on baseUrl change or an invalidate()
// on login/switch is picked up.
setClineModelAllowListResolver(async () => {
	const allow = await getGatewayCredentialService().fetchModelAllowList();
	return { status: allow.status, modelIds: allow.models.map((model) => model.id) };
});

// Model-key re-resolve on an auth-flavored model failure (checklist #9): the
// runtime calls this after a gateway 401/403 before reading the key back. Drop
// the cached wallet and re-inject a fresh sk-; the account login is never
// touched. Non-gateway providers decline so the retry stays a no-op there.
setGatewayModelKeyRefreshHandler(async (providerId) => {
	if (providerId !== "cline" && providerId !== "cline-pass") return false;
	invalidateGatewayCredentials();
	const credentials = await syncGatewayCredentials(undefined, {
		forceRefresh: true,
	});
	return Boolean(credentials?.bound && credentials.apiKey && credentials.baseUrl);
});

/** Best-effort server-side session revocation before local logout cleanup. */
export async function postGatewayLogout(): Promise<void> {
	try {
		await getGatewayCredentialService().postLogout();
	} catch {
		// Never blocks sign-out; the JWT still expires on its own.
	}
}

/**
 * Fetch gateway credentials for the signed-in account and inject the model
 * apiKey/baseUrl into providers.json. Non-blocking by contract: when the
 * wallet is not ready the gateway provider stays unconfigured and the
 * credential error copy surfaces via the account views.
 */
export async function syncGatewayCredentials(
	manager = new ProviderSettingsManager(),
	options?: { forceRefresh?: boolean },
): Promise<GatewayCredentials | undefined> {
	try {
		const expectedAccountId = getClineAccountId();
		const credentials = await getGatewayCredentialService().getCredentials({
			forceRefresh: options?.forceRefresh ?? false,
		});
		const existing = manager.getProviderSettings("cline");
		if (
			!existing?.auth?.accessToken ||
			(expectedAccountId &&
				existing.auth.accountId?.trim() !== expectedAccountId)
		) {
			// Signed out or switched account while the fetch was in flight.
			return credentials;
		}
		if (!credentials.bound || !credentials.apiKey || !credentials.baseUrl) {
			// Wallet is disabled/unprovisioned/activating: clear any stale sk- on disk
			// so a previous account's or revoked key can never be reused.
			clearStoredGatewayCredentials(manager);
			return credentials;
		}
		manager.saveProviderSettings(
			{
				...existing,
				provider: "cline",
				apiKey: credentials.apiKey,
				baseUrl: credentials.baseUrl,
			},
			{ tokenSource: "oauth" },
		);
		return credentials;
	} catch {
		// A credential fetch failure leaves the provider unconfigured; the
		// account views render the mapped status instead of throwing here.
		return undefined;
	}
}
