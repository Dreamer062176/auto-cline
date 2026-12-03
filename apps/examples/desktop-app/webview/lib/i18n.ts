import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import zhChat from "@/locales/zh-CN/chat.json";
import zhCommon from "@/locales/zh-CN/common.json";
import zhConnectors from "@/locales/zh-CN/connectors.json";
import zhMarketplace from "@/locales/zh-CN/marketplace.json";
import zhOnboarding from "@/locales/zh-CN/onboarding.json";
import zhRoutine from "@/locales/zh-CN/routine.json";
import zhSessions from "@/locales/zh-CN/sessions.json";
import zhSettings from "@/locales/zh-CN/settings.json";
import zhUi from "@/locales/zh-CN/ui-components.json";

export const UI_LANGUAGE_STORAGE_KEY = "cline.ui.language";
export const REPLY_LANGUAGE_STORAGE_KEY = "cline.reply.language";

export const APP_LANGUAGES = ["en", "zh-CN"] as const;

export type AppLanguage = (typeof APP_LANGUAGES)[number];

export function isAppLanguage(value: unknown): value is AppLanguage {
	return value === "en" || value === "zh-CN";
}

export function isI18nTestRuntime(): boolean {
	return process.env.VITEST === "true" || process.env.NODE_ENV === "test";
}

function readStorage(key: string): string | null {
	if (typeof window === "undefined") return null;
	try {
		return window.localStorage.getItem(key);
	} catch {
		return null;
	}
}

function writeStorage(key: string, value: string): void {
	if (typeof window === "undefined") return;
	try {
		window.localStorage.setItem(key, value);
	} catch {
		// Private browsing and embedded webviews can reject storage writes.
	}
}

/** Stored interface language, or the browser default when nothing is saved. */
export function readUiLanguage(): AppLanguage {
	if (isI18nTestRuntime() || typeof window === "undefined") return "en";
	const stored = readStorage(UI_LANGUAGE_STORAGE_KEY);
	if (isAppLanguage(stored)) return stored;
	const navigatorLanguage = window.navigator?.language ?? "";
	return navigatorLanguage.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}

/** Stored reply language. Missing values stay English so prompts are unchanged. */
export function readReplyLanguage(): AppLanguage {
	if (isI18nTestRuntime() || typeof window === "undefined") return "en";
	const stored = readStorage(REPLY_LANGUAGE_STORAGE_KEY);
	return isAppLanguage(stored) ? stored : "en";
}

export function htmlLang(language: AppLanguage): "en" | "zh-CN" {
	return language === "zh-CN" ? "zh-CN" : "en";
}

export function applyDocumentLang(language: AppLanguage): void {
	if (typeof document === "undefined") return;
	document.documentElement.lang = htmlLang(language);
}

/** Apply interface language to DOM, i18next, and native shell without persisting to localStorage. */
export async function applyUiLanguage(language: AppLanguage): Promise<void> {
	applyDocumentLang(language);
	await i18n.changeLanguage(language);
	await syncNativeUiLanguage(language);
}

export async function setStoredUiLanguage(
	language: AppLanguage,
): Promise<void> {
	writeStorage(UI_LANGUAGE_STORAGE_KEY, language);
	await applyUiLanguage(language);
}

async function syncNativeUiLanguage(language: AppLanguage): Promise<void> {
	if (typeof window === "undefined" || isI18nTestRuntime()) return;
	try {
		const { desktopClient, isTauriAvailable } = await import(
			"@/lib/desktop-client"
		);
		if (!isTauriAvailable()) return;
		await desktopClient.invoke("set_ui_language", { language });
	} catch {
		// The browser shell has no tray or application menu.
	}
}

export function setStoredReplyLanguage(language: AppLanguage): void {
	writeStorage(REPLY_LANGUAGE_STORAGE_KEY, language);
}

/**
 * Runs from the document head before the webview paints. Keep this
 * self-contained: the browser executes it before the client bundle loads.
 * It only sets `lang`. Visible copy stays English until React applies i18n.
 */
export const UI_LANGUAGE_BOOTSTRAP_SCRIPT = `(() => {
	const root = document.documentElement;
	let lang = "en";
	try {
		const stored = window.localStorage.getItem(${JSON.stringify(UI_LANGUAGE_STORAGE_KEY)});
		if (stored === "zh-CN" || stored === "en") {
			lang = stored;
		} else if ((navigator.language || "").toLowerCase().indexOf("zh") === 0) {
			lang = "zh-CN";
		}
	} catch {}
	root.lang = lang;
})();`;

void i18n.use(initReactI18next).init({
	resources: {
		"zh-CN": {
			common: zhCommon,
			chat: zhChat,
			sessions: zhSessions,
			settings: zhSettings,
			onboarding: zhOnboarding,
			routine: zhRoutine,
			connectors: zhConnectors,
			marketplace: zhMarketplace,
			ui: zhUi,
		},
	},
	lng: "en",
	fallbackLng: "en",
	interpolation: { escapeValue: false },
	returnNull: false,
});

export { i18n };
