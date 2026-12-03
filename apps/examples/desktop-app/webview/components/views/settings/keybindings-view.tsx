"use client";

import { Kbd, KbdGroup } from "@cline/ui";
import { Keyboard } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { desktopClient } from "@/lib/desktop-client";
import {
	acceleratorFromEvent,
	acceleratorKeys,
	canonicalAccelerator,
	DEFAULT_QUIT_HOLD_MS,
	defaultKeybindings,
	isMacPlatform,
	KEYBINDING_DEFINITIONS,
	type KeybindingActionId,
	type KeybindingEntry,
	type ResolvedKeybindings,
	saveKeybindings,
	suspendShortcuts,
	useKeybindings,
} from "@/lib/keybindings";
import { cn } from "@/lib/utils";
import { PageFrame, PageHeader } from "../page-layout";

function ShortcutRecorder({
	value,
	onChange,
}: {
	value: string;
	onChange: (key: string) => void;
}) {
	const { t } = useTranslation("settings");
	const [recording, setRecording] = useState(false);
	const [invalidShortcut, setInvalidShortcut] = useState(false);
	const modifierHint = isMacPlatform()
		? t("keybindingMacModifiers", { defaultValue: "⌘, ⌃, or ⌥" })
		: t("keybindingOtherModifiers", { defaultValue: "Ctrl or Alt" });

	useEffect(() => {
		if (!recording) return;
		// The keys being recorded must not run their current action meanwhile:
		// holding the quit keys to re-record them would otherwise quit the app.
		const release = suspendShortcuts();
		const onKeyDown = (event: KeyboardEvent) => {
			event.preventDefault();
			event.stopImmediatePropagation();
			if (event.key === "Escape") {
				setRecording(false);
				return;
			}
			if (event.key === "Backspace" || event.key === "Delete") {
				onChange("");
				setRecording(false);
				return;
			}
			const accelerator = acceleratorFromEvent(event);
			if (!accelerator) {
				setInvalidShortcut(true);
				return;
			}
			onChange(accelerator);
			setRecording(false);
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			release();
		};
	}, [onChange, recording]);

	return (
		<Button
			className={cn("min-w-32", recording && "ring-2 ring-primary")}
			onBlur={() => setRecording(false)}
			onClick={() => {
				setInvalidShortcut(false);
				setRecording((current) => !current);
			}}
			size="sm"
			title={t("keybindingRecordHint", {
				defaultValue:
					"Click, then press a shortcut with {{modifiers}}, or F1–F24. Esc cancels, Backspace unbinds.",
				modifiers: modifierHint,
			})}
			type="button"
			variant="outline"
		>
			{recording ? (
				invalidShortcut ? (
					t("keybindingUseModifiers", {
						defaultValue: "Use {{modifiers}}, or F1–F24",
						modifiers: modifierHint,
					})
				) : (
					t("keybindingPressShortcut", { defaultValue: "Press shortcut…" })
				)
			) : value ? (
				<KbdGroup>
					{acceleratorKeys(value).map((part) => (
						<Kbd key={part}>{part}</Kbd>
					))}
				</KbdGroup>
			) : (
				t("keybindingUnbound", { defaultValue: "Unbound" })
			)}
		</Button>
	);
}

export function KeybindingsContent() {
	const { t } = useTranslation("settings");
	const stored = useKeybindings();
	const [draft, setDraft] = useState<ResolvedKeybindings>(stored);
	const [error, setError] = useState<string | null>(null);
	// Every save is broadcast back as `stored`; while any save is still in
	// flight those broadcasts may predate the current draft, so they are
	// ignored rather than rolling newer edits back.
	const pendingSaves = useRef(0);

	// Follow external changes (file edits, other windows).
	useEffect(() => {
		if (pendingSaves.current === 0) setDraft(stored);
	}, [stored]);

	const persist = (next: ResolvedKeybindings) => {
		setDraft(next);
		setError(null);
		pendingSaves.current += 1;
		void saveKeybindings(next)
			.catch((cause) =>
				setError(cause instanceof Error ? cause.message : String(cause)),
			)
			.finally(() => {
				pendingSaves.current -= 1;
			});
	};

	const update = (id: KeybindingActionId, patch: Partial<KeybindingEntry>) =>
		persist({ ...draft, [id]: { ...draft[id], ...patch } });

	const conflicts = (id: KeybindingActionId) => {
		// Compare platform-resolved shortcuts so "Cmd+N" clashes with "Mod+N".
		const key = canonicalAccelerator(draft[id].key);
		if (!key) return null;
		return (
			KEYBINDING_DEFINITIONS.find(
				(other) =>
					other.id !== id && canonicalAccelerator(draft[other.id].key) === key,
			) ?? null
		);
	};

	return (
		<PageFrame>
			<PageHeader
				actions={
					<div className="flex gap-2">
						<Button
							onClick={() =>
								void desktopClient
									.invoke("open_keybindings_file")
									.catch(() => {})
							}
							type="button"
							variant="outline"
						>
							{t("openKeybindingsFile", {
								defaultValue: "Open keybindings.json",
							})}
						</Button>
						<Button
							onClick={() => persist(defaultKeybindings())}
							type="button"
							variant="outline"
						>
							{t("resetToDefaults", { defaultValue: "Reset to defaults" })}
						</Button>
					</div>
				}
				description={t("keybindingsDescription", {
					defaultValue:
						"Click a shortcut to record a new one. Changes are saved to local keybindings.json file",
				})}
				icon={Keyboard}
				title={t("keybindingsTitle", { defaultValue: "Keybindings" })}
			/>
			{error ? (
				<p className="mb-4 text-sm text-destructive">
					{t("keybindingsSaveFailed", {
						defaultValue: "Could not save keybindings: {{error}}",
						error,
					})}
				</p>
			) : null}
			<div className="divide-y rounded-lg border">
				{KEYBINDING_DEFINITIONS.map((definition) => {
					const entry = draft[definition.id];
					const label = t(`keybindingAction.${definition.id}.label`, {
						defaultValue: definition.label,
					});
					const description = t(
						`keybindingAction.${definition.id}.description`,
						{ defaultValue: definition.description },
					);
					const conflict = conflicts(definition.id);
					const conflictLabel = conflict
						? t(`keybindingAction.${conflict.id}.label`, {
								defaultValue: conflict.label,
							})
						: null;
					return (
						<div
							className="flex items-center justify-between gap-6 px-4 py-3"
							key={definition.id}
						>
							<div className="min-w-0">
								<p className="text-sm font-medium">{label}</p>
								<p className="text-xs text-muted-foreground">
									{description}
								</p>
								{conflictLabel ? (
									<p className="mt-1 text-xs text-destructive">
										{t("keybindingConflict", {
											defaultValue: "Also assigned to “{{action}}”.",
											action: conflictLabel,
										})}
									</p>
								) : null}
							</div>
							<div className="flex shrink-0 items-center gap-3">
								{definition.supportsHold && entry.key ? (
									<label
										className="flex items-center gap-2 text-xs text-muted-foreground"
										htmlFor={`keybinding-hold-${definition.id}`}
									>
										{t("keybindingHoldSeconds", { defaultValue: "Hold (s)" })}
										<Input
											aria-label={t("keybindingHoldTime", {
												defaultValue: "{{action}} hold time in seconds",
												action: label,
											})}
											id={`keybinding-hold-${definition.id}`}
											className="h-8 w-16"
											min={0}
											max={5}
											onChange={(event) => {
												const seconds = Number(event.target.value);
												if (!Number.isFinite(seconds)) return;
												update(definition.id, {
													holdMs: Math.round(
														Math.min(5, Math.max(0, seconds)) * 1000,
													),
												});
											}}
											step={0.1}
											type="number"
											value={(entry.holdMs ?? 0) / 1000}
										/>
									</label>
								) : null}
								<ShortcutRecorder
									onChange={(key) =>
										update(definition.id, {
											key,
											...(definition.supportsHold && !entry.holdMs
												? { holdMs: DEFAULT_QUIT_HOLD_MS }
												: {}),
										})
									}
									value={entry.key}
								/>
							</div>
						</div>
					);
				})}
			</div>
		</PageFrame>
	);
}
