export const CLINE_ENVIRONMENT_ENV = "CLINE_ENVIRONMENT";
export const CLINE_ENVIRONMENT_OVERRIDE_ENV = "CLINE_ENVIRONMENT_OVERRIDE";

export type ClineEnvironment = "production" | "staging" | "local";

export interface ClineEnvironmentConfig {
	/** Account-facing URLs only. Model gateway URLs must come from
	 * `GET /api/v1/gateway/credentials`; nothing in here implies a model host. */
	readonly environment: ClineEnvironment;
	readonly appBaseUrl: string;
	readonly apiBaseUrl: string;
	readonly mcpBaseUrl: string;
	readonly workOsClientId: string;
	/** Whether the deployed account server backs the Cline web_search
	 * endpoint. Our self-hosted auth-server does not, so callers (and the
	 * provider tool registry) must not surface that capability. */
	readonly supportsWebSearch: boolean;
	/** Whether the deployed server implements `/v1/mcp` (MCP marketplace).
	 * The self-hosted auth-server has no such route; entry points must be
	 * hidden instead of silently failing at request time. */
	readonly supportsMcpMarketplace: boolean;
}

// Placeholder default for decoupled builds; real deployment URLs are injected
// at build/runtime via CLINE_API_BASE_URL (never a hardcoded public IP or cline.bot).
const SELF_HOSTED_ACCOUNT_BASE_URL = "https://auth.solis.local";

export const CLINE_ENVIRONMENTS: Readonly<
	Record<ClineEnvironment, ClineEnvironmentConfig>
> = {
	production: {
		environment: "production",
		// Decoupled build: account/auth served by our own auth-server.
		// Injected at build/runtime via CLINE_API_BASE_URL. Never falls back
		// to the official Cline services in this build.
		appBaseUrl: SELF_HOSTED_ACCOUNT_BASE_URL,
		apiBaseUrl: SELF_HOSTED_ACCOUNT_BASE_URL,
		mcpBaseUrl: `${SELF_HOSTED_ACCOUNT_BASE_URL}/v1/mcp`,
		workOsClientId: "client_01K3A541FN8TA3EPPHTD2325AR",
		supportsWebSearch: false,
		supportsMcpMarketplace: false,
	},
	staging: {
		environment: "staging",
		// Upstream Cline services, kept for comparison/development only.
		appBaseUrl: "https://staging-app.cline.bot",
		apiBaseUrl: "https://core-api.staging.int.cline.bot",
		mcpBaseUrl: "https://core-api.staging.int.cline.bot/v1/mcp",
		workOsClientId: "client_01K3A5415VF6QBQBG3XYCW91G6",
		supportsWebSearch: true,
		supportsMcpMarketplace: true,
	},
	local: {
		environment: "local",
		appBaseUrl: "http://localhost:3000",
		apiBaseUrl: "http://localhost:7777",
		mcpBaseUrl: "http://localhost:7777/v1/mcp",
		workOsClientId: "client_01K6XQAY7JK6T5HXVSZW2S5VYK",
		supportsWebSearch: true,
		supportsMcpMarketplace: true,
	},
};

export const DEFAULT_CLINE_ENVIRONMENT: ClineEnvironment = "production";

export interface ResolveClineEnvironmentOptions {
	env?: Partial<NodeJS.ProcessEnv>;
}

function normalizeClineEnvironment(
	value: string | undefined,
): ClineEnvironment | undefined {
	const normalized = value?.trim().toLowerCase();
	if (
		normalized === "production" ||
		normalized === "staging" ||
		normalized === "local"
	) {
		return normalized;
	}
	return undefined;
}

function readProcessEnv(): NodeJS.ProcessEnv {
	// `process` may be absent in browser-style runtimes (this module ships
	// from the browser entry of `@cline/shared`). Treat its absence as "no
	// env vars set" so callers always get a deterministic default.
	if (typeof process === "undefined" || !process?.env) {
		return {};
	}
	return process.env;
}

export function resolveClineEnvironment(): ClineEnvironment {
	const env = readProcessEnv();
	return (
		normalizeClineEnvironment(env[CLINE_ENVIRONMENT_OVERRIDE_ENV]) ??
		normalizeClineEnvironment(env[CLINE_ENVIRONMENT_ENV]) ??
		DEFAULT_CLINE_ENVIRONMENT
	);
}

function getEnvConfig(env?: ClineEnvironment) {
	if (typeof env === "string") {
		return CLINE_ENVIRONMENTS[env];
	}
	return CLINE_ENVIRONMENTS[resolveClineEnvironment()];
}

function applyConfigOverrides(
	config: ClineEnvironmentConfig,
	env: NodeJS.ProcessEnv,
): ClineEnvironmentConfig {
	const rawApiBaseUrl = env.CLINE_API_BASE_URL?.trim().replace(/\/+$/, "");
	const rawAppBaseUrl = env.CLINE_APP_BASE_URL?.trim().replace(/\/+$/, "");
	if (rawApiBaseUrl || rawAppBaseUrl) {
		const apiBaseUrl = rawApiBaseUrl || config.apiBaseUrl;
		config = {
			...config,
			...(rawAppBaseUrl ? { appBaseUrl: rawAppBaseUrl } : {}),
			apiBaseUrl,
			mcpBaseUrl: `${apiBaseUrl}/v1/mcp`,
		};
	}

	return config;
}

export function getClineEnvironmentConfig(
	env?: ClineEnvironment,
): ClineEnvironmentConfig {
	const config = getEnvConfig(env);

	return applyConfigOverrides(config, readProcessEnv());
}

/**
 * Resolves a web app path, such as a server-provided
 * `ClineAccountUser.dataPrivacyPath`, against the Cline web app. Returns
 * undefined when either input is missing or the result would leave the app's
 * origin, so a bad path never becomes a link to somewhere else.
 */
export function resolveClineAppUrl(
	path: string | undefined,
	appBaseUrl: string | undefined,
): string | undefined {
	if (!path || !appBaseUrl) {
		return undefined;
	}
	try {
		const url = new URL(path, appBaseUrl);
		return url.origin === new URL(appBaseUrl).origin ? url.href : undefined;
	} catch {
		return undefined;
	}
}
