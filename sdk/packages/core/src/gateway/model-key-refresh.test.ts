import { afterEach, describe, expect, it, vi } from "vitest";
import {
	refreshGatewayModelKey,
	resetGatewayModelKeyRefreshHandlerForTests,
	setGatewayModelKeyRefreshHandler,
} from "./model-key-refresh";

describe("gateway model-key refresh bridge (checklist item 9)", () => {
	afterEach(() => resetGatewayModelKeyRefreshHandlerForTests());

	it("reports false with no handler registered (non-gateway no-op)", async () => {
		expect(await refreshGatewayModelKey("cline")).toBe(false);
	});

	it("forwards the provider and returns the handler result", async () => {
		const handler = vi.fn(async () => true);
		setGatewayModelKeyRefreshHandler(handler);
		expect(await refreshGatewayModelKey("cline-pass")).toBe(true);
		expect(handler).toHaveBeenCalledWith("cline-pass");
	});

	it("swallows a throwing handler as false so the login is never cleared", async () => {
		setGatewayModelKeyRefreshHandler(async () => {
			throw new Error("boom");
		});
		expect(await refreshGatewayModelKey("cline")).toBe(false);
	});
});
