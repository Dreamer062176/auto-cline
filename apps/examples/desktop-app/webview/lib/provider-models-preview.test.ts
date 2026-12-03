import { describe, expect, it, vi } from "vitest";
import {
	extractPreviewModelIds,
	modelsUrlForBase,
	previewProviderModels,
} from "./provider-models-preview";

describe("previewProviderModels", () => {
	it("appends /models to an OpenAI-compatible base URL", () => {
		expect(modelsUrlForBase("https://api.example.com/v1/")).toBe(
			"https://api.example.com/v1/models",
		);
		expect(modelsUrlForBase("https://api.example.com/v1/models")).toBe(
			"https://api.example.com/v1/models",
		);
	});

	it("reads OpenAI data arrays and plain model arrays", () => {
		expect(
			extractPreviewModelIds({ data: [{ id: "gpt-4.1" }, { id: " " }] }),
		).toEqual(["gpt-4.1"]);
		expect(extractPreviewModelIds(["claude-sonnet"])).toEqual([
			"claude-sonnet",
		]);
	});

	it("sends the API key only to the provider origin", async () => {
		const fetchImpl = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ data: [{ id: "demo-model" }] }),
		});
		await expect(
			previewProviderModels(
				{
					baseUrl: "https://api.example.com/v1",
					apiKey: "sk-test",
					headers: { "X-Title": "Cline" },
				},
				fetchImpl,
			),
		).resolves.toEqual(["demo-model"]);
		expect(fetchImpl).toHaveBeenCalledWith(
			"https://api.example.com/v1/models",
			expect.objectContaining({
				method: "GET",
				redirect: "error",
			}),
		);
		const headers = fetchImpl.mock.calls[0]?.[1].headers as Headers;
		expect(headers.get("Authorization")).toBe("Bearer sk-test");
		expect(headers.get("X-Title")).toBe("Cline");
	});
});
