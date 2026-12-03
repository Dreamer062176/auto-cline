export interface ProviderModelsPreviewInput {
	baseUrl: string;
	apiKey?: string;
	modelsSourceUrl?: string;
	headers?: Record<string, string>;
}

function parseModelIdList(input: unknown): string[] {
	if (!Array.isArray(input)) return [];
	return input
		.map((item) => {
			if (typeof item === "string") return item.trim();
			if (item && typeof item === "object") {
				const entry = item as { id?: unknown; name?: unknown; model?: unknown };
				for (const value of [entry.id, entry.name, entry.model]) {
					if (typeof value === "string" && value.trim()) {
						return value.trim();
					}
				}
			}
			return "";
		})
		.filter((id) => id.length > 0);
}

export function extractPreviewModelIds(payload: unknown): string[] {
	const rootArray = parseModelIdList(payload);
	if (rootArray.length > 0) return rootArray;
	if (!payload || typeof payload !== "object") return [];
	const data = payload as { data?: unknown; models?: unknown };
	const direct = parseModelIdList(data.data ?? data.models);
	if (direct.length > 0) return direct;
	if (
		data.models &&
		typeof data.models === "object" &&
		!Array.isArray(data.models)
	) {
		return Object.keys(data.models).filter((key) => key.trim().length > 0);
	}
	return [];
}

/** OpenAI-compatible list URL for a provider base, appending `/models` when needed. */
export function modelsUrlForBase(baseUrl: string): string {
	const url = new URL(baseUrl.trim());
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new Error("Base URL must start with http:// or https://");
	}
	if (!url.hostname) {
		throw new Error("Base URL is missing a host");
	}
	const path = url.pathname.replace(/\/+$/, "");
	if (!path.endsWith("/models")) {
		url.pathname = `${path}/models`;
	}
	url.hash = "";
	return url.toString();
}

function sameOrigin(left: string, right: string): boolean {
	try {
		return new URL(left).origin === new URL(right).origin;
	} catch {
		return false;
	}
}

export async function previewProviderModels(
	input: ProviderModelsPreviewInput,
	fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
	const baseUrl = input.baseUrl.trim();
	const source = input.modelsSourceUrl?.trim();
	const url = source || modelsUrlForBase(baseUrl);
	const target = new URL(url);
	if (target.protocol !== "http:" && target.protocol !== "https:") {
		throw new Error("Model URL must start with http:// or https://");
	}
	const headers = new Headers();
	const trusted = sameOrigin(url, baseUrl);
	if (trusted) {
		const apiKey = input.apiKey?.trim();
		if (apiKey) headers.set("Authorization", `Bearer ${apiKey}`);
		for (const [name, value] of Object.entries(input.headers ?? {})) {
			const headerName = name.trim();
			if (headerName && typeof value === "string") {
				headers.set(headerName, value);
			}
		}
	}
	let hasHeaders = false;
	headers.forEach(() => {
		hasHeaders = true;
	});
	const response = await fetchImpl(target.toString(), {
		method: "GET",
		...(hasHeaders ? { headers, redirect: "error" as const } : {}),
		signal: AbortSignal.timeout(8_000),
	});
	if (!response.ok) {
		throw new Error(
			`failed to fetch models from ${target.toString()}: HTTP ${response.status}`,
		);
	}
	const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;
	let payload: unknown;
	if (typeof response.text === "function") {
		const rawText = await response.text();
		if (rawText.length > MAX_PREVIEW_BYTES) {
			throw new Error(
				`Model list response from ${target.toString()} exceeded ${MAX_PREVIEW_BYTES} bytes`,
			);
		}
		payload = JSON.parse(rawText) as unknown;
	} else {
		payload = (await response.json()) as unknown;
	}
	return [...new Set(extractPreviewModelIds(payload))];
}
