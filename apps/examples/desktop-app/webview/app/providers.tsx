"use client";

import { useEffect, type ReactNode } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import { UiMessagesProvider } from "@cline/ui";
import zhUiMessages from "@/locales/zh-CN/ui-components.json";
import {
	applyUiLanguage,
	i18n,
	readUiLanguage,
} from "@/lib/i18n";

/**
 * First render stays on English so it matches the server HTML. The stored
 * interface language is applied after mount without overwriting an unset
 * localStorage preference.
 */
export function AppProviders({ children }: { children: ReactNode }) {
	useEffect(() => {
		const language = readUiLanguage();
		void applyUiLanguage(language);
	}, []);

	return (
		<I18nextProvider i18n={i18n}>
			<UiMessageBridge>{children}</UiMessageBridge>
		</I18nextProvider>
	);
}

function UiMessageBridge({ children }: { children: ReactNode }) {
	const { i18n: instance } = useTranslation();
	const dict = instance.language === "zh-CN" ? zhUiMessages : {};
	return <UiMessagesProvider dict={dict}>{children}</UiMessagesProvider>;
}
