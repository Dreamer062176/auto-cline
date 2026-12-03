import { describe, expect, it } from "vitest";
import { appendPreferredLanguage } from "./preferred-language";

describe("appendPreferredLanguage", () => {
	it("leaves English sessions unchanged", () => {
		expect(appendPreferredLanguage("You are Cline.", {})).toBe("You are Cline.");
		expect(
			appendPreferredLanguage("You are Cline.", { responseLanguage: "en" }),
		).toBe("You are Cline.");
	});

	it("appends the preferred language after the assembled prompt", () => {
		expect(
			appendPreferredLanguage("You are Cline.", {
				responseLanguage: "zh-CN",
			}),
		).toBe("You are Cline.\n\n# Preferred Language\n\nSpeak in zh-CN.");
	});
});
