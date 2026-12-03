"use client";

import { AgentApprovalCard } from "@cline/ui";
import { Clock3, ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

export type ToolApprovalRequestItem = {
	requestId: string;
	sessionId: string;
	createdAt: string;
	toolCallId: string;
	toolName: string;
	input?: unknown;
	iteration?: number;
	agentId?: string;
	conversationId?: string;
};

export function formatApprovalTimestamp(
	raw: string,
	pendingLabel = "Pending now",
): string {
	const parsed = new Date(raw);
	if (Number.isNaN(parsed.getTime())) {
		return pendingLabel;
	}
	return parsed.toLocaleString();
}

function formatApprovalInput(input: unknown): string {
	if (input == null) {
		return "{}";
	}
	if (typeof input === "string") {
		return input;
	}
	try {
		return JSON.stringify(input, null, 2);
	} catch {
		return String(input);
	}
}

export function ToolApprovalPanel({
	items,
	pendingActions,
	requestErrors,
	onApprove,
	onReject,
}: {
	items: ToolApprovalRequestItem[];
	pendingActions: Record<string, "approving" | "rejecting">;
	requestErrors: Record<string, string>;
	onApprove: (requestId: string) => void;
	onReject: (requestId: string) => void;
}) {
	const { t } = useTranslation("chat");
	return (
		<section className="rounded-xl border border-amber-400/40 bg-amber-500/5 p-3">
			<div className="flex items-center gap-2 text-sm font-medium text-foreground">
				<ShieldAlert className="h-4 w-4 text-amber-500" />
				{t("toolApprovalRequired", {
					defaultValue: "Tool approval required",
				})}
			</div>
			<p className="mt-1 text-xs text-muted-foreground">
				{t("toolApprovalHint", {
					defaultValue:
						"Review each tool call and approve or reject it before execution.",
				})}
			</p>
			<div className="mt-3 flex flex-col gap-2">
				{items.map((item) => {
					const pendingAction = pendingActions[item.requestId];
					const error = requestErrors[item.requestId];
					return (
						<AgentApprovalCard
							description={
								<>
									{t("approvalRequest", {
										id: item.requestId,
										defaultValue: "Request {{id}}",
									})}
									{item.iteration != null
										? t("approvalIteration", {
												n: item.iteration,
												defaultValue: " · Iteration {{n}}",
											})
										: ""}
								</>
							}
							detail={formatApprovalInput(item.input)}
							error={error}
							key={item.requestId}
							meta={
								<>
									<Clock3 className="h-3 w-3" />
									{formatApprovalTimestamp(
										item.createdAt,
										t("pendingNow", { defaultValue: "Pending now" }),
									)}
								</>
							}
							onApprove={() => onApprove(item.requestId)}
							onReject={() => onReject(item.requestId)}
							responding={
								pendingAction === "approving"
									? "approve"
									: pendingAction === "rejecting"
										? "reject"
										: undefined
							}
							title={item.toolName}
						/>
					);
				})}
			</div>
		</section>
	);
}
