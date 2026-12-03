export type PreferredLanguageConfig = {
	responseLanguage?: unknown;
	response_language?: unknown;
};

/** Appends the VS Code preferred-language block after the assembled prompt. */
export function appendPreferredLanguage(
	prompt: string,
	config: PreferredLanguageConfig,
): string {
	const language = config.responseLanguage ?? config.response_language;
	if (language !== "zh-CN") return prompt;
	const block = "# Preferred Language\n\nSpeak in zh-CN.";
	return prompt ? `${prompt}\n\n${block}` : block;
}
