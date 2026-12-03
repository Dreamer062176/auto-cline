"use client";

import { ThinkingBlock } from "@cline/ui/components/agent-chat";
import { useTranslation } from "react-i18next";
import { MemoizedMarkdown } from "../../../ui/markdown";

function thoughtLabel(
	t: (key: string, options: { defaultValue: string; n?: number }) => string,
	durationMilliseconds: number | undefined,
	streaming: boolean,
): string {
	if (streaming || durationMilliseconds === undefined) {
		return t("thinking", { defaultValue: "Thinking" });
	}
	const seconds =
		durationMilliseconds === 0
			? 0
			: Math.max(1, Math.round(durationMilliseconds / 1000));
	return t("thoughtFor", { defaultValue: "Thought for {{n}}s", n: seconds });
}

/** The shared ThinkingBlock with the app's Markdown pipeline as its body. */
export function ReasoningBlock({
	content,
	durationMilliseconds,
	redacted,
	streaming = false,
}: {
	content: string;
	durationMilliseconds?: number;
	redacted: boolean;
	streaming?: boolean;
}) {
	const { t } = useTranslation("chat");
	const displayContent = content || (redacted ? "[redacted]" : "");
	if (!displayContent) {
		return null;
	}

	return (
		<ThinkingBlock
			className="my-0"
			durationMilliseconds={durationMilliseconds}
			isStreaming={streaming}
			label={thoughtLabel(t, durationMilliseconds, streaming)}
			redacted={redacted}
		>
			<MemoizedMarkdown
				classNames="text-sm"
				content={displayContent}
				streaming={streaming}
			/>
		</ThinkingBlock>
	);
}
