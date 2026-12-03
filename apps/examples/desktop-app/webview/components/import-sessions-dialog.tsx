"use client";

import {
	AlertCircle,
	CheckCircle2,
	ChevronDown,
	ChevronRight,
	Loader2,
	Search,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { getInitialChatConfig } from "@/hooks/chat-session/constants";
import { basenamePath, formatRelativeTime } from "@/hooks/use-session-history";
import { desktopClient } from "@/lib/desktop-client";
import {
	type ImportableSession,
	importSelectionKey,
	type ListImportableSessionsResponse,
	SESSION_IMPORT_TOOL_LABELS,
	SESSION_IMPORT_TOOL_ORDER,
	type SessionImportProgressEvent,
	type SessionImportResult,
} from "@/lib/session-import";
import { cn } from "@/lib/utils";

type ImportPhase = "loading" | "pick" | "importing" | "done";

type ImportSessionsDialogProps = {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** Called after at least one session imported successfully. */
	onImported?: () => void;
};

/**
 * Provider/model a new chat would start with right now, resolved the same
 * way a new chat resolves it (remembered selection, then the built-in
 * default). Imported sessions are stamped with it so "continue this in
 * Cline" runs on what the user actually uses instead of the source tool's
 * provider. Reading model-selection storage directly is not enough: the
 * composer only records a model when the user picks one explicitly, so
 * anyone on the default model has no entry there.
 */
function resumeTarget(): { provider: string; model: string } {
	const { provider, model } = getInitialChatConfig();
	return { provider, model };
}

function matchesQuery(session: ImportableSession, query: string): boolean {
	if (!query) return true;
	const haystack =
		`${session.title} ${session.cwd} ${session.preview ?? ""}`.toLowerCase();
	return query
		.toLowerCase()
		.split(/\s+/)
		.every((term) => haystack.includes(term));
}

export function ImportSessionsDialog({
	open,
	onOpenChange,
	onImported,
}: ImportSessionsDialogProps) {
	const { t } = useTranslation("settings");
	const [phase, setPhase] = useState<ImportPhase>("loading");
	const [scanError, setScanError] = useState<string | null>(null);
	const [sessions, setSessions] = useState<ImportableSession[]>([]);
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const [collapsedTools, setCollapsedTools] = useState<Set<string>>(new Set());
	const [query, setQuery] = useState("");
	const [progress, setProgress] = useState<{ done: number; total: number }>({
		done: 0,
		total: 0,
	});
	const [results, setResults] = useState<SessionImportResult[]>([]);

	const scan = useCallback(async () => {
		setPhase("loading");
		setScanError(null);
		try {
			const response =
				await desktopClient.invoke<ListImportableSessionsResponse>(
					"list_importable_sessions",
					{},
					// Scanning reads every source session file once; large
					// histories can take longer than the default RPC timeout.
					{ timeoutMs: 120_000 },
				);
			setSessions(response.sessions ?? []);
			setPhase("pick");
		} catch (error) {
			setScanError(error instanceof Error ? error.message : String(error));
			setPhase("pick");
		}
	}, []);

	// Fresh state on every open, then scan.
	useEffect(() => {
		if (!open) return;
		setSelected(new Set());
		setCollapsedTools(new Set());
		setQuery("");
		setResults([]);
		setProgress({ done: 0, total: 0 });
		void scan();
	}, [open, scan]);

	useEffect(() => {
		if (!open) return;
		return desktopClient.subscribe("session_import_progress", (payload) => {
			const event = payload as SessionImportProgressEvent | undefined;
			if (!event || typeof event.index !== "number") return;
			setProgress({ done: event.index + 1, total: event.total });
			if (event.result) {
				setResults((previous) => [...previous, event.result]);
			}
		});
	}, [open]);

	const visibleSessions = useMemo(
		() => sessions.filter((session) => matchesQuery(session, query.trim())),
		[sessions, query],
	);

	const groups = useMemo(
		() =>
			SESSION_IMPORT_TOOL_ORDER.map((tool) => ({
				tool,
				sessions: visibleSessions.filter((session) => session.tool === tool),
			})).filter((group) => group.sessions.length > 0),
		[visibleSessions],
	);

	const selectableKeys = useCallback(
		(items: ImportableSession[]) =>
			items
				.filter((session) => !session.alreadyImportedSessionId)
				.map((session) => importSelectionKey(session.tool, session.sourceId)),
		[],
	);

	const isFiltering = query.trim().length > 0;
	const visibleSelectableKeys = selectableKeys(visibleSessions);
	const selectedVisibleCount = visibleSelectableKeys.filter((key) =>
		selected.has(key),
	).length;
	const allVisibleSelected =
		visibleSelectableKeys.length > 0 &&
		selectedVisibleCount === visibleSelectableKeys.length;

	const toggleAll = (items: ImportableSession[], checked: boolean) => {
		setSelected((previous) => {
			const next = new Set(previous);
			for (const key of selectableKeys(items)) {
				if (checked) next.add(key);
				else next.delete(key);
			}
			return next;
		});
	};

	const startImport = async () => {
		const selections = sessions
			.filter((session) =>
				selected.has(importSelectionKey(session.tool, session.sourceId)),
			)
			.map((session) => ({ tool: session.tool, sourceId: session.sourceId }));
		if (selections.length === 0) return;
		setPhase("importing");
		setResults([]);
		setProgress({ done: 0, total: selections.length });
		try {
			const response = await desktopClient.invoke<{
				results: SessionImportResult[];
			}>(
				"import_sessions",
				{ selections, ...resumeTarget() },
				{ timeoutMs: null },
			);
			// The progress events already streamed results; trust the final
			// response as the authoritative list.
			setResults(response.results ?? []);
			if ((response.results ?? []).some((result) => result.ok)) {
				onImported?.();
			}
		} catch (error) {
			setResults([
				{
					tool: "claude-code",
					sourceId: "",
					ok: false,
					error: error instanceof Error ? error.message : String(error),
				},
			]);
		}
		setPhase("done");
	};

	const succeeded = results.filter((result) => result.ok);
	const failures = results.filter((result) => !result.ok);
	const importableCount = sessions.filter(
		(session) => !session.alreadyImportedSessionId,
	).length;

	return (
		<Dialog
			onOpenChange={(next) => {
				// Don't let a stray overlay click abandon a running import.
				if (!next && phase === "importing") return;
				onOpenChange(next);
			}}
			open={open}
		>
			{/* The single column must be minmax(0,1fr): with the default auto
			    track, one unbreakable string in a session title widens the
			    column's min-content beyond the fixed dialog width and
			    overflow-hidden clips the header and search field. The explicit
			    sm:max-w-none is needed because the primitive's sm:max-w-lg
			    survives class merging across variants. */}
			<DialogContent className="grid h-[min(680px,calc(100dvh-2rem))] w-[min(620px,calc(100vw-2rem))] max-w-none grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] gap-4 overflow-hidden sm:max-w-none">
				<DialogHeader>
					<DialogTitle>
						{t("importSessions", { defaultValue: "Import sessions" })}
					</DialogTitle>
					<DialogDescription>
						{t("importDialogDescription", {
							defaultValue:
								"Bring your conversation history from other coding tools into Cline. Imported sessions appear in your history and can be continued here.",
						})}
					</DialogDescription>
				</DialogHeader>

				{phase === "loading" ? (
					<div className="flex min-h-0 flex-col items-center justify-center gap-3 text-muted-foreground">
						<Loader2 className="size-5 animate-spin" />
						<p className="text-sm">
							{t("importScanningForSessions", {
								defaultValue: "Scanning for sessions…",
							})}
						</p>
					</div>
				) : null}

				{phase === "pick" ? (
					<div className="flex min-h-0 flex-col gap-3">
						{scanError ? (
							<p className="text-sm text-destructive" role="alert">
								{t("importScanFailed", {
									defaultValue: "Couldn't scan for sessions: {{error}}",
									error: scanError,
								})}
							</p>
						) : null}
						{sessions.length === 0 && !scanError ? (
							<div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 text-center">
								<p className="text-sm font-medium text-foreground">
									{t("importNoSessionsFound", {
										defaultValue: "No sessions found",
									})}
								</p>
								<p className="max-w-sm text-sm text-muted-foreground">
									{t("importNothingFound", {
										defaultValue:
											"Cline looks for local history from Claude Code, Codex, and opencode. Nothing importable turned up on this machine.",
									})}
								</p>
							</div>
						) : null}
						{sessions.length > 0 ? (
							<>
								<div className="relative shrink-0">
									<Search className="-translate-y-1/2 pointer-events-none absolute left-2.5 top-1/2 size-4 text-muted-foreground" />
									<Input
										aria-label={t("importFilterSessions", {
											defaultValue: "Filter sessions",
										})}
										className="h-8 pl-8"
										onChange={(event) => setQuery(event.target.value)}
										placeholder={t("importFilterPlaceholder", {
											defaultValue: "Filter by title or folder",
										})}
										value={query}
									/>
								</div>
								<div className="flex shrink-0 items-center gap-2 border-b pb-2">
									<Checkbox
										aria-label={t("importSelectAllSessions", {
											defaultValue: "Select all sessions",
										})}
										checked={
											allVisibleSelected
												? true
												: selectedVisibleCount > 0
													? "indeterminate"
													: false
										}
										disabled={visibleSelectableKeys.length === 0}
										id="import-select-all"
										onCheckedChange={(checked) =>
											toggleAll(visibleSessions, checked === true)
										}
									/>
									<label
										className="cursor-pointer text-sm text-foreground"
										htmlFor="import-select-all"
									>
										{t("importSelectAll", { defaultValue: "Select all" })}
									</label>
									<span className="ml-auto text-xs text-muted-foreground">
										{t("importSelectedOf", {
											defaultValue: "{{selected}} of {{total}} selected",
											selected: selectedVisibleCount,
											total: visibleSelectableKeys.length,
										})}
									</span>
								</div>
								<div className="min-h-0 flex-1 overflow-y-auto pr-1">
									{groups.map((group) => {
										const keys = selectableKeys(group.sessions);
										const selectedInGroup = keys.filter((key) =>
											selected.has(key),
										).length;
										const allChecked =
											keys.length > 0 && selectedInGroup === keys.length;
										// A collapsed section would hide filter matches, so
										// filtering forces every section open.
										const collapsed =
											!isFiltering && collapsedTools.has(group.tool);
										return (
											<section className="mb-4" key={group.tool}>
												<div className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background py-1.5">
													<Checkbox
														aria-label={t("importSelectAllTool", {
															defaultValue: "Select all {{tool}} sessions",
															tool: SESSION_IMPORT_TOOL_LABELS[group.tool],
														})}
														checked={
															allChecked
																? true
																: selectedInGroup > 0
																	? "indeterminate"
																	: false
														}
														disabled={keys.length === 0}
														onCheckedChange={(checked) =>
															toggleAll(group.sessions, checked === true)
														}
													/>
													<button
														aria-expanded={!collapsed}
														className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm py-0.5 text-left hover:text-foreground"
														onClick={() =>
															setCollapsedTools((previous) => {
																const next = new Set(previous);
																if (next.has(group.tool)) {
																	next.delete(group.tool);
																} else {
																	next.add(group.tool);
																}
																return next;
															})
														}
														type="button"
													>
														<h3 className="text-sm font-semibold text-foreground">
															{SESSION_IMPORT_TOOL_LABELS[group.tool]}
														</h3>
														<span className="text-xs text-muted-foreground">
															{group.sessions.length}
															{selectedInGroup > 0
																? t("importGroupSelected", {
																		defaultValue: " · {{count}} selected",
																		count: selectedInGroup,
																	})
																: ""}
														</span>
														{collapsed ? (
															<ChevronRight className="ml-auto size-4 shrink-0 text-muted-foreground" />
														) : (
															<ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground" />
														)}
													</button>
												</div>
												<ul hidden={collapsed}>
													{group.sessions.map((session) => {
														const key = importSelectionKey(
															session.tool,
															session.sourceId,
														);
														const alreadyImported = Boolean(
															session.alreadyImportedSessionId,
														);
														const checked = selected.has(key);
														const checkboxId = `import-session-${key}`;
														return (
															<li key={key}>
																<label
																	className={cn(
																		"flex cursor-pointer items-start gap-2.5 rounded-md px-1.5 py-2 hover:bg-muted/40",
																		alreadyImported &&
																			"cursor-default opacity-60",
																	)}
																	htmlFor={checkboxId}
																>
																	<Checkbox
																		aria-label={t("importSessionNamed", {
																			defaultValue:
																				'Import "{{title}}"',
																			title: session.title,
																		})}
																		checked={checked}
																		className="mt-0.5"
																		disabled={alreadyImported}
																		id={checkboxId}
																		onCheckedChange={(next) =>
																			setSelected((previous) => {
																				const nextSet = new Set(previous);
																				if (next === true) nextSet.add(key);
																				else nextSet.delete(key);
																				return nextSet;
																			})
																		}
																	/>
																	<span className="min-w-0 flex-1">
																		<span className="flex min-w-0 items-start gap-2">
																			<span className="line-clamp-2 min-w-0 break-words text-sm text-foreground">
																				{session.title}
																			</span>
																			{alreadyImported ? (
																				<Badge
																					className="shrink-0"
																					variant="secondary"
																				>
																					{t("imported", {
																						defaultValue: "Imported",
																					})}
																				</Badge>
																			) : null}
																		</span>
																		<span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
																			<span className="shrink-0">
																				{formatRelativeTime(
																					new Date(
																						session.updatedAtMs,
																					).toISOString(),
																				)}
																			</span>
																			<span aria-hidden>·</span>
																			<span className="shrink-0">
																				{session.messageCount === 1
																					? t("importOneMessage", {
																							defaultValue: "{{count}} message",
																							count: session.messageCount,
																						})
																					: t("importManyMessages", {
																							defaultValue: "{{count}} messages",
																							count: session.messageCount,
																						})}
																			</span>
																			{session.cwd ? (
																				<>
																					<span aria-hidden>·</span>
																					<span className="min-w-0 truncate">
																						{basenamePath(session.cwd)}
																					</span>
																				</>
																			) : null}
																		</span>
																	</span>
																</label>
															</li>
														);
													})}
												</ul>
											</section>
										);
									})}
									{groups.length === 0 ? (
										<p className="py-8 text-center text-sm text-muted-foreground">
											{t("importNoMatch", {
												defaultValue: 'No sessions match "{{query}}".',
												query: query.trim(),
											})}
										</p>
									) : null}
								</div>
							</>
						) : null}
					</div>
				) : null}

				{phase === "importing" ? (
					<div className="flex min-h-0 flex-col gap-4">
						<div className="flex flex-col gap-2">
							<div className="flex items-center justify-between text-sm">
								<span className="text-foreground">
									{t("importingSessions", {
										defaultValue: "Importing sessions…",
									})}
								</span>
								<span className="text-muted-foreground">
									{progress.done} / {progress.total}
								</span>
							</div>
							<Progress
								value={
									progress.total > 0
										? (progress.done / progress.total) * 100
										: 0
								}
							/>
						</div>
						<ul className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1 text-sm">
							{results.map((result) => (
								<li
									className="flex items-center gap-2"
									key={importSelectionKey(result.tool, result.sourceId)}
								>
									{result.ok ? (
										<CheckCircle2 className="size-4 shrink-0 text-muted-foreground" />
									) : (
										<AlertCircle className="size-4 shrink-0 text-destructive" />
									)}
									<span className="min-w-0 truncate text-muted-foreground">
										{result.title ?? result.sourceId}
									</span>
								</li>
							))}
						</ul>
					</div>
				) : null}

				{phase === "done" ? (
					<div className="flex min-h-0 flex-col gap-3">
						<p className="text-sm text-foreground">
							{succeeded.length > 0
								? succeeded.length === 1
									? t("importedOneSession", {
											defaultValue: "Imported {{count}} session.",
											count: succeeded.length,
										})
									: t("importedManySessions", {
											defaultValue: "Imported {{count}} sessions.",
											count: succeeded.length,
										})
								: t("importNoneImported", {
										defaultValue: "No sessions were imported.",
									})}
							{failures.length > 0
								? t("importFailures", {
										defaultValue: " {{count}} failed.",
										count: failures.length,
									})
								: succeeded.length > 0
									? t("importInHistory", {
											defaultValue: " They're in your history now.",
										})
									: ""}
						</p>
						{failures.length > 0 ? (
							<ul className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 text-sm">
								{failures.map((failure) => (
									<li
										className="flex items-start gap-2"
										key={importSelectionKey(failure.tool, failure.sourceId)}
									>
										<AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
										<span className="min-w-0">
											<span className="block truncate text-foreground">
												{failure.title ?? failure.sourceId}
											</span>
											<span className="block text-xs text-muted-foreground">
												{failure.error}
											</span>
										</span>
									</li>
								))}
							</ul>
						) : null}
					</div>
				) : null}

				<DialogFooter>
					{phase === "pick" ? (
						<>
							<span className="mr-auto self-center text-xs text-muted-foreground">
								{selected.size > 0
									? t("importSelectedCount", {
											defaultValue: "{{count}} selected",
											count: selected.size,
										})
									: importableCount > 0
										? t("importAvailableCount", {
												defaultValue: "{{count}} available",
												count: importableCount,
											})
										: ""}
							</span>
							<Button
								onClick={() => onOpenChange(false)}
								type="button"
								variant="ghost"
							>
								{t("cancel", { defaultValue: "Cancel" })}
							</Button>
							<Button
								disabled={selected.size === 0}
								onClick={() => void startImport()}
								type="button"
							>
								{selected.size > 0
									? t("importCount", {
											defaultValue: "Import {{count}}",
											count: selected.size,
										})
									: t("import", { defaultValue: "Import" })}
							</Button>
						</>
					) : null}
					{phase === "importing" ? (
						<Button disabled type="button">
							<Loader2 className="size-4 animate-spin" />
							{t("importing", { defaultValue: "Importing…" })}
						</Button>
					) : null}
					{phase === "done" ? (
						<Button onClick={() => onOpenChange(false)} type="button">
							{t("done", { defaultValue: "Done" })}
						</Button>
					) : null}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
