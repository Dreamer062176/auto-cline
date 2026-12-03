"use client";

import { AgentImageLightboxContent } from "@cline/ui";
import { useTranslation } from "react-i18next";
import type { ChatMessageImage } from "@/lib/chat-schema";

export function ChatImageLightbox({
	image,
	onClose,
}: {
	image: ChatMessageImage;
	onClose: () => void;
}) {
	const { t } = useTranslation("chat");
	const expanded = t("expandedAttachment", {
		defaultValue: "Expanded attachment",
	});
	return (
		<div
			aria-label={expanded}
			aria-modal="true"
			className="absolute inset-0 z-50 flex items-center justify-center bg-background/95 p-4 backdrop-blur-sm"
			role="dialog"
		>
			<AgentImageLightboxContent
				src={`data:${image.mediaType};base64,${image.data}`}
				alt={expanded}
				onClose={onClose}
			/>
		</div>
	);
}
