import { describe, expect, it } from "vitest";
import { safeParseSettings, toProviderConfig } from "./provider-settings";

describe("provider settings", () => {
	it("uses the gateway-issued key as the Cline runtime API key, never the JWT", () => {
		const config = toProviderConfig({
			provider: "cline",
			model: "anthropic/claude-sonnet-4.6",
			apiKey: "sk-gateway",
			auth: {
				accessToken: "oauth-access-token",
			},
		});

		expect(config.apiKey).toBe("sk-gateway");
		expect(config.accessToken).toBe("oauth-access-token");

		// Per-key wallet: an account JWT alone no longer doubles as a model key.
		expect(
			toProviderConfig({
				provider: "cline",
				model: "anthropic/claude-sonnet-4.6",
				auth: { accessToken: "oauth-access-token" },
			}).apiKey,
		).toBeUndefined();
	});

	it("accepts the Bedrock apikey authentication alias", () => {
		const result = safeParseSettings({
			provider: "bedrock",
			model: "anthropic.claude-sonnet-4-5-20250929-v1:0",
			aws: {
				authentication: "apikey",
				region: "us-east-1",
			},
		});

		expect(result.success).toBe(true);
		if (!result.success) {
			throw new Error("expected Bedrock apikey settings to parse");
		}

		expect(toProviderConfig(result.data).aws).toEqual(
			expect.objectContaining({
				authentication: "apikey",
			}),
		);
	});

	it("resolves the regional endpoint from apiLine when no base URL is set", () => {
		expect(
			toProviderConfig({ provider: "zai", apiLine: "china" }),
		).toMatchObject({
			apiLine: "china",
			baseUrl: "https://open.bigmodel.cn/api/paas/v4",
		});

		expect(
			toProviderConfig({ provider: "moonshot", apiLine: "china" }),
		).toMatchObject({
			baseUrl: "https://api.moonshot.cn/v1",
		});

		expect(
			toProviderConfig({ provider: "qwen", apiLine: "international" }),
		).toMatchObject({
			baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
		});
	});

	it("lets an explicit base URL win over apiLine", () => {
		expect(
			toProviderConfig({
				provider: "zai",
				apiLine: "china",
				baseUrl: "https://proxy.example.com/v4",
			}),
		).toMatchObject({
			baseUrl: "https://proxy.example.com/v4",
		});
	});

	it("limits ChatGPT subscription known models to the Codex catalog", () => {
		const knownModels = toProviderConfig({
			provider: "openai-codex",
		}).knownModels;
		const modelIds = Object.keys(knownModels ?? {});

		expect(modelIds).toEqual(
			expect.arrayContaining(["gpt-5.5", "gpt-5.6-terra"]),
		);
		expect(modelIds).not.toContain("gpt-4o");
		expect(modelIds).not.toContain("gpt-4.1");
		expect(modelIds).not.toContain("chatgpt-image-latest");
		expect(modelIds).not.toContain("gpt-5.4-nano");
		expect(knownModels?.["gpt-5.5"]).toMatchObject({
			contextWindow: 400_000,
			maxInputTokens: 272_000 * 0.95,
		});
	});

	it("keeps the provider default base URL when no apiLine is set", () => {
		expect(toProviderConfig({ provider: "zai" })).toMatchObject({
			baseUrl: "https://api.z.ai/api/paas/v4",
		});
		expect(toProviderConfig({ provider: "moonshot" })).toMatchObject({
			baseUrl: "https://api.moonshot.ai/v1",
		});
	});
});
