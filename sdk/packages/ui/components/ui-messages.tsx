"use client";

import {
	createContext,
	useContext,
	useEffect,
	type ReactNode,
} from "react";

export type UiMessageVars = Record<string, string | number>;

const UiMessagesContext = createContext<Record<string, string>>({});

let activeMessages: Record<string, string> = {};

function fillTemplate(template: string, vars?: UiMessageVars): string {
	if (!vars) return template;
	let filled = template;
	for (const [name, value] of Object.entries(vars)) {
		filled = filled.replaceAll(`{{${name}}}`, String(value));
	}
	return filled;
}

/** English fallback when the host has not registered a dictionary. */
export function getUiMessage(
	key: string,
	fallback: string,
	vars?: UiMessageVars,
): string {
	return fillTemplate(activeMessages[key] ?? fallback, vars);
}

export function registerUiMessages(dict: Record<string, string>): void {
	activeMessages = dict;
}

/**
 * Context copy of the registry. Hosts wrap their tree so shared components
 * re-render when the language changes. Unregistered keys keep the English
 * fallback, so VS Code and tests stay English.
 */
export function UiMessagesProvider({
	dict,
	children,
}: {
	dict: Record<string, string>;
	children: ReactNode;
}) {
	useEffect(() => {
		const previous = activeMessages;
		activeMessages = dict;
		return () => {
			activeMessages = previous;
		};
	}, [dict]);

	return (
		<UiMessagesContext.Provider value={dict}>
			{children}
		</UiMessagesContext.Provider>
	);
}

export function useUiMessage(
	key: string,
	fallback: string,
	vars?: UiMessageVars,
): string {
	const dict = useContext(UiMessagesContext);
	return fillTemplate(dict[key] ?? fallback, vars);
}
