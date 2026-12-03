// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	i18n,
	readReplyLanguage,
	readUiLanguage,
	REPLY_LANGUAGE_STORAGE_KEY,
	setStoredReplyLanguage,
	setStoredUiLanguage,
	UI_LANGUAGE_STORAGE_KEY,
} from "./i18n";

beforeEach(() => {
	window.localStorage.clear();
});

afterEach(async () => {
	await i18n.changeLanguage("en");
});

describe("desktop language storage", () => {
	it("keeps tests on English even when the browser language is Chinese", () => {
		expect(readUiLanguage()).toBe("en");
		expect(readReplyLanguage()).toBe("en");
	});

	it("writes both language keys", async () => {
		await setStoredUiLanguage("zh-CN");
		setStoredReplyLanguage("zh-CN");
		expect(window.localStorage.getItem(UI_LANGUAGE_STORAGE_KEY)).toBe("zh-CN");
		expect(window.localStorage.getItem(REPLY_LANGUAGE_STORAGE_KEY)).toBe(
			"zh-CN",
		);
		expect(document.documentElement.lang).toBe("zh-CN");
	});
});
