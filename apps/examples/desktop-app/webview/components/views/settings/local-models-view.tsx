"use client";

import {
	Download,
	Loader2,
	Play,
	SlidersHorizontal,
	Square,
	Trash2,
	X,
} from "lucide-react";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { desktopClient } from "@/lib/desktop-client";
import {
	DEFAULT_LOCAL_CONTEXT_WINDOW,
	describeModelPlacement,
	describeUnloadTime,
	evaluateLocalModelFit,
	formatContext,
	formatGb,
	formatMemory,
	getLocalMemoryBudget,
	getMachineMemoryBytes,
	getRecommendedLocalModel,
	isLocalRuntime,
	LOCAL_MODEL_CATALOG,
	LOCAL_MODEL_PULL_PROGRESS_EVENT,
	LOCAL_RUNTIMES,
	type LocalHardwareInfo,
	type LocalModelCatalogEntry,
	type LocalModelFit,
	type LocalModelPullProgress,
	type LocalModelsStatus,
	type LocalRuntime,
	normalizeLocalModelName,
} from "@/lib/local-models";
import {
	readModelSelectionStorageFromWindow,
	selectChatModel,
} from "@/lib/model-selection";
import {
	loadProviderModels,
	publishProviderModels,
} from "@/lib/provider-model-catalog";
import { cn } from "@/lib/utils";
import { PageFrame, PageHeader } from "../page-layout";
import { InUseBadge } from "./in-use-badge";
import { LocalModelDetailsDialog } from "./local-model-details-dialog";
import { LocalRuntimeSetup } from "./local-runtime-setup";

type SettingsT = (
	key: string,
	options?: { defaultValue: string; [key: string]: unknown },
) => string;

type ModelAction = "using" | "loading" | "unloading" | "deleting";
type InstalledModel = LocalModelsStatus["installed"][number];
type RunningModel = LocalModelsStatus["running"][number];

const FIT_LABELS: Record<LocalModelFit, { text: string; className: string }> = {
	great: {
		text: "Runs well on this machine",
		className: "text-emerald-600 dark:text-emerald-400",
	},
	slow: {
		text: "Will run slowly on this machine",
		className: "text-amber-700 dark:text-amber-300",
	},
	"too-large": {
		text: "Too large for this machine",
		className: "text-destructive",
	},
};

const CAPABILITY_LABELS: Record<string, string> = {
	tools: "Tools",
	thinking: "Thinking",
	vision: "Vision",
};

/** Polling is quicker while waiting for the user to install or start the runtime. */
const WAITING_FOR_RUNTIME_POLL_MS = 3000;
const POLL_MS = 10_000;
const RUNTIME_STORAGE_KEY = "cline.local-models.runtime.v1";

const RUNTIME_BLURBS: Record<LocalRuntime, string> = {
	ollama: "Lightweight and open source. Runs quietly in the background.",
	lmstudio:
		"Desktop app with its own model browser. Runs MLX models for extra speed on Apple Silicon.",
};

/** The runtime picked here before, else the one Cline is chatting with. */
function readPreferredRuntime(): LocalRuntime | undefined {
	if (typeof window === "undefined") {
		return undefined;
	}
	const saved = window.localStorage.getItem(RUNTIME_STORAGE_KEY);
	if (isLocalRuntime(saved)) {
		return saved;
	}
	const { lastProvider } = readModelSelectionStorageFromWindow();
	return isLocalRuntime(lastProvider) ? lastProvider : undefined;
}

function readChatSelection(): { provider: string; model?: string } {
	const selection = readModelSelectionStorageFromWindow();
	return {
		provider: selection.lastProvider,
		model: selection.lastModelByProvider[selection.lastProvider],
	};
}

function describeHardware(hardware: LocalHardwareInfo, t: SettingsT): string {
	const memory = `${Math.round(hardware.totalMemoryGb)} GB`;
	if (hardware.unifiedMemory) {
		return t("localHardwareUnified", {
			defaultValue: "{{cpu}} · {{memory}} unified memory",
			cpu: hardware.cpuModel,
			memory,
		});
	}
	if (hardware.gpus.length > 0) {
		const gpus = hardware.gpus
			.map((gpu) => `${gpu.name} (${Math.round(gpu.memoryGb)} GB)`)
			.join(", ");
		return t("localHardwareGpu", {
			defaultValue: "{{gpus}} · {{memory}} RAM",
			gpus,
			memory,
		});
	}
	return t("localHardwareNoGpu", {
		defaultValue:
			"{{cpu}} · {{memory}} RAM · No supported GPU detected",
		cpu: hardware.cpuModel,
		memory,
	});
}

function describeLoaded(running: RunningModel, t: SettingsT): string {
	const placement = describeModelPlacement(running);
	if (!placement) return t("localLoaded", { defaultValue: "Loaded" });
	if (placement === "on CPU") {
		return t("localLoadedOnCpu", { defaultValue: "Loaded on CPU" });
	}
	if (placement === "on GPU") {
		return t("localLoadedOnGpu", { defaultValue: "Loaded on GPU" });
	}
	const percent = /^(\d+)% on GPU$/.exec(placement);
	if (percent) {
		return t("localLoadedPercentGpu", {
			defaultValue: "Loaded {{percent}}% on GPU",
			percent: percent[1],
		});
	}
	return t("localLoadedPlacement", {
		defaultValue: "Loaded {{placement}}",
		placement,
	});
}

function describeUnload(expiresAtMs: number | undefined, t: SettingsT): string {
	const unload = describeUnloadTime(expiresAtMs);
	if (!unload) return "";
	if (unload === "stays loaded until unloaded") {
		return t("localStaysLoaded", {
			defaultValue: "stays loaded until unloaded",
		});
	}
	const prefix = "unloads at ";
	const suffix = " if idle";
	if (unload.startsWith(prefix) && unload.endsWith(suffix)) {
		return t("localUnloadsAt", {
			defaultValue: "unloads at {{time}} if idle",
			time: unload.slice(prefix.length, -suffix.length),
		});
	}
	return unload;
}

function describeRunning(running: RunningModel, t: SettingsT) {
	return [
		describeLoaded(running, t),
		formatMemory(running.sizeBytes),
		running.contextLength > 0 ? formatContext(running.contextLength) : "",
		describeUnload(running.expiresAtMs, t),
	]
		.filter(Boolean)
		.join(" · ");
}

function describeInstalled(model: InstalledModel, t: SettingsT) {
	return [
		formatGb(model.sizeBytes),
		model.parameterSize,
		model.quantization,
		...model.capabilities
			.map((capability) =>
				CAPABILITY_LABELS[capability]
					? t(`localCapability.${capability}`, {
							defaultValue: CAPABILITY_LABELS[capability],
						})
					: "",
			)
			.filter(Boolean),
		model.contextLength > 0
			? t("localUpToContext", {
					defaultValue: "up to {{context}}",
					context: formatContext(model.contextLength),
				})
			: "",
	]
		.filter(Boolean)
		.join(" · ");
}

function SectionHeading({
	title,
	aside,
}: {
	title: string;
	aside?: ReactNode;
}) {
	return (
		<div className="mb-2 flex items-baseline justify-between gap-3">
			<p className="text-sm font-semibold text-foreground">{title}</p>
			{aside ? (
				<span className="text-xs text-muted-foreground">{aside}</span>
			) : null}
		</div>
	);
}

function StorageBar({
	modelsBytes,
	disk,
}: {
	modelsBytes: number;
	disk: NonNullable<LocalModelsStatus["disk"]>;
}) {
	const { t } = useTranslation("settings");
	const percent = (bytes: number) =>
		`${Math.max(0, Math.min(100, (bytes / disk.totalBytes) * 100))}%`;
	const otherBytes = Math.max(
		0,
		disk.totalBytes - disk.freeBytes - modelsBytes,
	);
	return (
		<div className="mb-3 flex flex-col gap-1.5">
			<div className="flex h-2 overflow-hidden rounded-full bg-muted">
				<div className="bg-primary" style={{ width: percent(modelsBytes) }} />
				<div
					className="bg-muted-foreground/30"
					style={{ width: percent(otherBytes) }}
				/>
			</div>
			<div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
				<span className="flex items-center gap-1.5">
					<span className="inline-block size-2 rounded-full bg-primary" />
					{t("localStorageModels", {
						defaultValue: "Models {{size}}",
						size: formatGb(modelsBytes),
					})}
				</span>
				<span className="flex items-center gap-1.5">
					<span className="inline-block size-2 rounded-full bg-muted-foreground/30" />
					{t("localStorageOther", {
						defaultValue: "Other files {{size}}",
						size: formatGb(otherBytes),
					})}
				</span>
				<span className="flex items-center gap-1.5">
					<span className="inline-block size-2 rounded-full border bg-muted" />
					{t("localStorageFree", {
						defaultValue: "Free {{size}}",
						size: formatGb(disk.freeBytes),
					})}
				</span>
			</div>
		</div>
	);
}

function RuntimePicker({
	value,
	runtimes,
	onChange,
}: {
	value: LocalRuntime | undefined;
	runtimes: LocalModelsStatus["runtimes"] | undefined;
	onChange: (runtime: LocalRuntime) => void;
}) {
	const { t } = useTranslation("settings");
	return (
		<div>
			<SectionHeading
				title={t("localRunModelsWith", { defaultValue: "Run models with" })}
			/>
			<RadioGroup
				aria-label={t("localModelRuntime", {
					defaultValue: "Local model runtime",
				})}
				className="sm:grid-cols-2"
				onValueChange={(next) => {
					if (isLocalRuntime(next)) onChange(next);
				}}
				value={value ?? ""}
			>
				{(Object.keys(LOCAL_RUNTIMES) as LocalRuntime[]).map((runtime) => {
					const summary = runtimes?.[runtime];
					return (
						<label
							className="flex cursor-pointer items-start gap-3 rounded-lg border bg-card px-4 py-3 transition-colors hover:bg-surface-hover has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:ring-1 has-[[data-state=checked]]:ring-primary"
							htmlFor={`local-runtime-${runtime}`}
							key={runtime}
						>
							<RadioGroupItem
								className="mt-0.5"
								id={`local-runtime-${runtime}`}
								value={runtime}
							/>
							<span className="flex min-w-0 flex-1 flex-col gap-1.5">
								<span className="flex items-center justify-between gap-2">
									<span className="text-sm font-semibold text-foreground">
										{LOCAL_RUNTIMES[runtime].name}
									</span>
									{summary ? (
										<span className="flex items-center gap-1.5 text-xs text-muted-foreground">
											<span
												className={cn(
													"inline-block size-2 rounded-full",
													summary.reachable
														? "bg-emerald-500"
														: summary.installed
															? "bg-amber-500"
															: "bg-muted-foreground/40",
												)}
											/>
											{summary.reachable
												? t("localRunning", { defaultValue: "Running" })
												: summary.installed
													? t("localNotRunning", {
															defaultValue: "Not running",
														})
													: t("localRuntimeNotInstalled", {
															defaultValue: "Not installed",
														})}
										</span>
									) : null}
								</span>
								<span className="text-xs text-muted-foreground">
									{t(`localRuntimeBlurb.${runtime}`, {
										defaultValue: RUNTIME_BLURBS[runtime],
									})}
								</span>
							</span>
						</label>
					);
				})}
			</RadioGroup>
		</div>
	);
}

export function LocalModelsContent() {
	const { t } = useTranslation("settings");
	const [runtime, setRuntime] = useState(readPreferredRuntime);
	const runtimeRef = useRef(runtime);
	const refreshGenerationRef = useRef(0);
	const [status, setStatus] = useState<LocalModelsStatus>();
	const [refreshing, setRefreshing] = useState(false);
	const [pulls, setPulls] = useState<Record<string, LocalModelPullProgress>>(
		{},
	);
	const [actions, setActions] = useState<Record<string, ModelAction>>({});
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [chatSelection, setChatSelection] = useState(readChatSelection);
	const [detailsModel, setDetailsModel] = useState<string>();
	const [pendingDelete, setPendingDelete] = useState<InstalledModel>();
	const shownRuntime = runtime ?? status?.runtime ?? "ollama";
	const runtimeName = LOCAL_RUNTIMES[shownRuntime].name;
	const normalize = (name: string) =>
		normalizeLocalModelName(shownRuntime, name);
	const activeModel =
		chatSelection.provider === shownRuntime && chatSelection.model
			? normalize(chatSelection.model)
			: undefined;

	const setModelError = useCallback(
		(model: string, message: string | undefined) => {
			setErrors(({ [model]: _, ...rest }) =>
				message ? { ...rest, [model]: message } : rest,
			);
		},
		[],
	);

	const refresh = useCallback(async ({ quiet = false } = {}) => {
		if (!quiet) setRefreshing(true);
		const generation = ++refreshGenerationRef.current;
		try {
			const requested = runtimeRef.current;
			// Without a saved choice, the backend picks whichever runtime is set up.
			const next = await desktopClient.invoke<LocalModelsStatus>(
				"get_local_models_status",
				requested ? { runtime: requested } : undefined,
			);
			if (
				requested !== runtimeRef.current ||
				generation !== refreshGenerationRef.current
			) {
				return;
			}
			if (!requested) {
				runtimeRef.current = next.runtime;
				setRuntime(next.runtime);
			}
			setStatus(next);
			// Downloads keep running in the backend while this page is closed.
			setPulls((prev) =>
				Object.fromEntries(
					next.activePulls.map((pull) => [
						pull.model,
						prev[pull.model] ?? pull,
					]),
				),
			);
		} catch (error) {
			console.error("Failed to read local models status:", error);
		} finally {
			if (!quiet) setRefreshing(false);
		}
	}, []);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	useEffect(
		() =>
			desktopClient.subscribe(LOCAL_MODEL_PULL_PROGRESS_EVENT, (payload) => {
				const progress = payload as LocalModelPullProgress;
				if (progress.runtime !== runtimeRef.current) {
					return;
				}
				if (!progress.done) {
					setPulls((prev) => ({ ...prev, [progress.model]: progress }));
					return;
				}
				setPulls(({ [progress.model]: _, ...rest }) => rest);
				setModelError(progress.model, progress.error);
				void refresh();
			}),
		[refresh, setModelError],
	);

	const reachable = status?.reachable ?? false;
	// Runtimes can start, stop, load a model for a chat, or unload an idle one at any time.
	useEffect(() => {
		const timer = window.setInterval(
			() => void refresh({ quiet: true }),
			reachable ? POLL_MS : WAITING_FOR_RUNTIME_POLL_MS,
		);
		const onFocus = () => void refresh({ quiet: true });
		window.addEventListener("focus", onFocus);
		return () => {
			window.clearInterval(timer);
			window.removeEventListener("focus", onFocus);
		};
	}, [reachable, refresh]);

	const selectRuntime = (next: LocalRuntime) => {
		window.localStorage.setItem(RUNTIME_STORAGE_KEY, next);
		if (next === runtimeRef.current) {
			return;
		}
		runtimeRef.current = next;
		setRuntime(next);
		setStatus(undefined);
		setPulls({});
		setErrors({});
		void refresh();
	};

	const startRuntime = async () => {
		const { started } = await desktopClient.invoke<{ started: boolean }>(
			"start_local_runtime",
			{ runtime: shownRuntime },
			{ timeoutMs: 75_000 },
		);
		await refresh();
		if (!started) {
			throw new Error(
				t("localRuntimeNoResponse", {
					defaultValue:
						"{{name}} didn't respond in time. Try opening it yourself.",
					name: runtimeName,
				}),
			);
		}
	};

	const runAction = useCallback(
		async (model: string, action: ModelAction, run: () => Promise<unknown>) => {
			setActions((prev) => ({ ...prev, [model]: action }));
			setModelError(model, undefined);
			try {
				await run();
			} catch (error) {
				setModelError(
					model,
					error instanceof Error ? error.message : String(error),
				);
			} finally {
				setActions(({ [model]: _, ...rest }) => rest);
				void refresh();
			}
		},
		[refresh, setModelError],
	);

	const startPull = useCallback(
		async (model: string) => {
			setModelError(model, undefined);
			try {
				const progress = await desktopClient.invoke<LocalModelPullProgress>(
					"pull_local_model",
					{ runtime: runtimeRef.current, model },
				);
				setPulls((prev) => ({ ...prev, [model]: prev[model] ?? progress }));
			} catch (error) {
				setModelError(
					model,
					error instanceof Error ? error.message : String(error),
				);
			}
		},
		[setModelError],
	);

	const catalogEntryFor = (model: string) =>
		LOCAL_MODEL_CATALOG.find(
			(entry) => normalize(entry.ids[shownRuntime]) === model,
		);

	const contextWindowFor = (model: string) => {
		if (model === activeModel && status?.contextWindow) {
			return status.contextWindow;
		}
		return (
			catalogEntryFor(model)?.contextWindow ?? DEFAULT_LOCAL_CONTEXT_WINDOW
		);
	};

	const loadModel = (model: string, contextWindow: number) =>
		// Loading a large model can take minutes.
		desktopClient.invoke(
			"load_local_model",
			{ runtime: shownRuntime, model, contextWindow },
			{ timeoutMs: null },
		);

	const unloadModel = (model: string) =>
		runAction(model, "unloading", () =>
			desktopClient.invoke("unload_local_model", {
				runtime: shownRuntime,
				model,
			}),
		);

	const switchToModel = (model: string, preferredContextWindow: number) =>
		runAction(model, "using", async () => {
			// Runtimes won't load past the model's own limit, so chat mustn't assume more.
			const limit = installed.get(model)?.contextLength;
			const contextWindow = limit
				? Math.min(preferredContextWindow, limit)
				: preferredContextWindow;
			const provider = shownRuntime;
			await desktopClient.invoke("save_provider_settings", {
				provider,
				settings: { model, contextWindow },
			});
			// The composer only offers providers whose models it knows about.
			publishProviderModels(provider, await loadProviderModels(provider));
			selectChatModel(provider, model);
			setChatSelection({ provider, model });
			// Warm the model up so the first message doesn't wait on a cold load.
			await loadModel(model, contextWindow);
		});

	const installed = useMemo(
		() =>
			new Map(
				(status?.installed ?? []).map((model) => [
					normalizeLocalModelName(status?.runtime ?? "ollama", model.name),
					model,
				]),
			),
		[status],
	);
	const running = useMemo(
		() =>
			new Map(
				(status?.running ?? []).map((model) => [
					normalizeLocalModelName(status?.runtime ?? "ollama", model.name),
					model,
				]),
			),
		[status],
	);
	const hardware = status?.hardware;
	const disk = status?.disk;
	const recommended = hardware ? getRecommendedLocalModel(hardware) : undefined;
	const installedBySize = [...installed.entries()].sort(
		([, a], [, b]) => b.sizeBytes - a.sizeBytes,
	);
	const modelsBytes = installedBySize.reduce(
		(sum, [, model]) => sum + model.sizeBytes,
		0,
	);
	const machineMemoryBytes = hardware ? getMachineMemoryBytes(hardware) : 0;
	const loadedBytes = [...running.values()].reduce(
		(sum, model) => sum + model.sizeBytes,
		0,
	);

	const renderModelRow = (
		model: string,
		{
			title,
			entry,
			details,
			section,
		}: {
			title: string;
			entry?: LocalModelCatalogEntry;
			details: ReactNode;
			section: "recommended" | "downloaded";
		},
	) => {
		const name = normalize(model);
		const installedModel = installed.get(name);
		const runningModel = running.get(name);
		const pull = pulls[model];
		const action = actions[name];
		const error = errors[model] ?? errors[name];
		const isActive = name === activeModel;
		// Catalog models are run from the recommended list; the downloaded list is for storage.
		const showRunControls = section === "recommended" || !catalogEntryFor(name);
		const fit =
			section === "recommended" && entry && hardware
				? evaluateLocalModelFit(entry.memoryGb, hardware)
				: undefined;
		const pullPercent =
			pull && pull.total > 0 ? (pull.completed / pull.total) * 100 : 0;
		const notEnoughDisk =
			!!entry && !!disk && entry.sizeGb * 1e9 > disk.freeBytes;

		return (
			<div
				className="flex flex-col gap-2 border-b px-4 py-4 last:border-b-0"
				key={`${section}-${model}`}
			>
				<div className="flex flex-wrap items-center gap-2">
					<span className="text-sm font-semibold text-foreground">{title}</span>
					{section === "recommended" && entry && entry === recommended ? (
						<Badge>
							{t("localRecommendedForYou", {
								defaultValue: "Recommended for you",
							})}
						</Badge>
					) : null}
					{isActive ? (
						<Badge
							className="border-emerald-400/50 text-emerald-600 dark:text-emerald-400"
							variant="outline"
						>
							{t("localInUse", { defaultValue: "In use" })}
						</Badge>
					) : null}
					{section === "recommended" && installedModel ? (
						<Badge variant="outline">
							{t("localDownloaded", { defaultValue: "Downloaded" })}
						</Badge>
					) : null}
					{section === "recommended"
						? entry?.tags.map((tag) => (
								<Badge key={tag} variant="muted">
									{t(`localTag.${tag}`, { defaultValue: tag })}
								</Badge>
							))
						: null}
				</div>
				{section === "recommended" && entry ? (
					<p className="text-sm text-muted-foreground">
						{t(
							`localModelDescription.${entry.ids.ollama.replace(/[^a-zA-Z0-9]+/g, "_")}`,
							{ defaultValue: entry.description },
						)}
					</p>
				) : null}
				<p className="text-xs text-muted-foreground">
					{details}
					{fit ? (
						<span className={FIT_LABELS[fit].className}>
							{" "}
							·{" "}
							{t(`localFit.${fit}`, { defaultValue: FIT_LABELS[fit].text })}
						</span>
					) : null}
				</p>
				{runningModel ? (
					<p className="flex items-center gap-1.5 text-xs text-foreground">
						<span className="inline-block size-2 rounded-full bg-emerald-500" />
						{describeRunning(runningModel, t)}
					</p>
				) : null}
				{pull ? (
					<div className="flex max-w-md flex-col gap-1">
						<Progress
							aria-label={t("localDownloadingName", {
								defaultValue: "Downloading {{name}}",
								name,
							})}
							className="h-1.5"
							value={pullPercent}
						/>
						<div className="flex justify-between gap-2 text-xs text-muted-foreground">
							<span className="truncate">
								{pull.total > 0
									? t("localDownloadingProgress", {
											defaultValue: "Downloading {{done}} of {{total}}",
											done: formatGb(pull.completed),
											total: formatGb(pull.total),
										})
									: pull.status}
							</span>
							{pull.total > 0 ? <span>{Math.floor(pullPercent)}%</span> : null}
						</div>
					</div>
				) : null}
				{error ? (
					<p className="break-words text-xs text-destructive" role="alert">
						{error}
					</p>
				) : null}
				<div className="mt-1 flex flex-wrap items-center gap-2">
					{!installedModel && !pull ? (
						<Button
							disabled={!reachable || notEnoughDisk}
							onClick={() => void startPull(model)}
							size="sm"
							type="button"
							variant={fit === "too-large" ? "outline" : "default"}
						>
							<Download />
							{entry
								? t("localDownloadSize", {
										defaultValue: "Download ({{size}} GB)",
										size: entry.sizeGb,
									})
								: t("localDownload", { defaultValue: "Download" })}
						</Button>
					) : null}
					{!installedModel && !pull && notEnoughDisk && disk ? (
						<span className="text-xs text-destructive">
							{t("localNotEnoughDisk", {
								defaultValue: "Not enough disk space ({{free}} free)",
								free: formatGb(disk.freeBytes),
							})}
						</span>
					) : null}
					{pull && LOCAL_RUNTIMES[shownRuntime].canCancelDownloads ? (
						<Button
							onClick={() =>
								void desktopClient.invoke("cancel_local_model_pull", {
									runtime: shownRuntime,
									model,
								})
							}
							size="sm"
							type="button"
							variant="outline"
						>
							<X />
							{t("cancel", { defaultValue: "Cancel" })}
						</Button>
					) : null}
					{installedModel && showRunControls && !isActive ? (
						<Button
							disabled={!!action}
							onClick={() =>
								void switchToModel(
									name,
									entry?.contextWindow ?? DEFAULT_LOCAL_CONTEXT_WINDOW,
								)
							}
							size="sm"
							type="button"
						>
							{action === "using" ? <Loader2 className="animate-spin" /> : null}
							{t("localUseWithCline", { defaultValue: "Use with Cline" })}
						</Button>
					) : null}
					{installedModel && showRunControls && !runningModel ? (
						<Button
							disabled={!!action}
							onClick={() =>
								void runAction(name, "loading", () =>
									loadModel(name, contextWindowFor(name)),
								)
							}
							size="sm"
							type="button"
							variant="outline"
						>
							{action === "loading" ? (
								<Loader2 className="animate-spin" />
							) : (
								<Play />
							)}
							{action === "loading"
								? t("localLoading", { defaultValue: "Loading…" })
								: t("localLoad", { defaultValue: "Load" })}
						</Button>
					) : null}
					{runningModel && showRunControls ? (
						<Button
							disabled={!!action}
							onClick={() => void unloadModel(name)}
							size="sm"
							type="button"
							variant="outline"
						>
							{action === "unloading" ? (
								<Loader2 className="animate-spin" />
							) : (
								<Square />
							)}
							{t("localUnload", { defaultValue: "Unload" })}
						</Button>
					) : null}
					{installedModel ? (
						<Button
							onClick={() => setDetailsModel(name)}
							size="sm"
							type="button"
							variant="ghost"
						>
							<SlidersHorizontal />
							{t("localDetails", { defaultValue: "Details" })}
						</Button>
					) : null}
					{installedModel && section === "downloaded" ? (
						<Button
							disabled={!!action || !installedModel.deletable}
							onClick={() => setPendingDelete(installedModel)}
							size="sm"
							title={
								installedModel.deletable
									? undefined
									: t("localDeleteUnsupported", {
											defaultValue:
												"Cline can only delete LM Studio Hub models with one variant, on this computer. Remove this one in {{name}}.",
											name: runtimeName,
										})
							}
							type="button"
							variant="ghost"
						>
							{action === "deleting" ? (
								<Loader2 className="animate-spin" />
							) : (
								<Trash2 />
							)}
							{t("delete", { defaultValue: "Delete" })}
						</Button>
					) : null}
				</div>
			</div>
		);
	};

	const budget = hardware ? getLocalMemoryBudget(hardware) : undefined;
	const deleteName = pendingDelete ? normalize(pendingDelete.name) : undefined;

	return (
		<PageFrame>
			<PageHeader
				description={
					<>
						{t("localModelsLead", {
							defaultValue:
								"Run models on your own machine with Ollama or LM Studio. Download one, then click",
						})}{" "}
						<span className="font-medium text-foreground">
							{t("localUseWithCline", { defaultValue: "Use with Cline" })}
						</span>{" "}
						{t("localModelsLeadTail", {
							defaultValue: "to switch Cline to it with the right settings.",
						})}
					</>
				}
				meta={<InUseBadge section="Local Models" />}
				title={t("localModelsTitle", { defaultValue: "Local Models" })}
			/>
			<section className="flex max-w-3xl flex-col gap-6">
				{hardware ? (
					<div className="flex flex-col gap-1 rounded-lg border bg-card px-4 py-3">
						<span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
							{t("localYourMachine", { defaultValue: "Your machine" })}
						</span>
						<span className="text-sm text-foreground">
							{describeHardware(hardware, t)}
						</span>
						{budget ? (
							<span className="text-xs text-muted-foreground">
								{budget.gpuGb > 0
									? t("localGpuBudget", {
											defaultValue:
												"Models needing up to ~{{size}} GB run fully on the GPU.",
											size: Math.floor(budget.gpuGb),
										})
									: t("localNoGpuBudget", {
											defaultValue:
												"Without a supported GPU, models run on the CPU and respond slowly.",
										})}
							</span>
						) : null}
					</div>
				) : null}

				<RuntimePicker
					onChange={selectRuntime}
					runtimes={status?.runtimes}
					value={runtime}
				/>

				<LocalRuntimeSetup
					key={shownRuntime}
					onRefresh={() => void refresh()}
					onStart={startRuntime}
					refreshing={refreshing}
					runtime={shownRuntime}
					status={status}
				/>

				{running.size > 0 ? (
					<div>
						<SectionHeading
							aside={
								machineMemoryBytes > 0
									? t("localMemoryOf", {
											defaultValue: "{{used}} of {{total}} memory",
											used: formatMemory(loadedBytes),
											total: formatMemory(machineMemoryBytes),
										})
									: undefined
							}
							title={t("localLoadedInMemory", {
								defaultValue: "Loaded in memory",
							})}
						/>
						<div className="overflow-hidden rounded-lg border">
							{[...running.entries()].map(([name, model]) => (
								<div
									className="flex items-center gap-4 border-b px-4 py-3 last:border-b-0"
									key={name}
								>
									<div className="flex min-w-0 flex-1 flex-col gap-1.5">
										<div className="flex items-center gap-2">
											<span className="inline-block size-2 shrink-0 rounded-full bg-emerald-500" />
											<span className="truncate text-sm font-medium text-foreground">
												{name}
											</span>
											{name === activeModel ? (
												<Badge
													className="border-emerald-400/50 text-emerald-600 dark:text-emerald-400"
													variant="outline"
												>
													{t("localInUse", { defaultValue: "In use" })}
												</Badge>
											) : null}
										</div>
										{machineMemoryBytes > 0 ? (
											<Progress
												aria-label={t("localMemoryUse", {
													defaultValue: "{{name}} memory use",
													name,
												})}
												className="h-1.5 max-w-md"
												value={(model.sizeBytes / machineMemoryBytes) * 100}
											/>
										) : null}
										<span className="text-xs text-muted-foreground">
											{describeRunning(model, t)}
										</span>
										{errors[name] ? (
											<span className="text-xs text-destructive" role="alert">
												{errors[name]}
											</span>
										) : null}
									</div>
									<Button
										disabled={!!actions[name]}
										onClick={() => void unloadModel(name)}
										size="sm"
										type="button"
										variant="outline"
									>
										{actions[name] === "unloading" ? (
											<Loader2 className="animate-spin" />
										) : (
											<Square />
										)}
										{t("localUnload", { defaultValue: "Unload" })}
									</Button>
								</div>
							))}
						</div>
					</div>
				) : null}

				<div>
					<SectionHeading
						title={t("localRecommendedModels", {
							defaultValue: "Recommended models",
						})}
					/>
					<div className="overflow-hidden rounded-lg border">
						{LOCAL_MODEL_CATALOG.map((entry) =>
							renderModelRow(entry.ids[shownRuntime], {
								title: entry.name,
								entry,
								section: "recommended",
								details: t("localCatalogDetails", {
									defaultValue:
										"{{id}} · {{size}} GB download · needs ~{{memory}} GB memory · {{context}}",
									id: entry.ids[shownRuntime],
									size: entry.sizeGb,
									memory: entry.memoryGb,
									context: formatContext(entry.contextWindow),
								}),
							}),
						)}
					</div>
				</div>

				{installedBySize.length > 0 ? (
					<div>
						<SectionHeading
							aside={
								installedBySize.length === 1
									? t("localDownloadedAsideOne", {
											defaultValue: "{{count}} model · {{size}}",
											count: installedBySize.length,
											size: formatGb(modelsBytes),
										})
									: t("localDownloadedAsideMany", {
											defaultValue: "{{count}} models · {{size}}",
											count: installedBySize.length,
											size: formatGb(modelsBytes),
										})
							}
							title={t("localDownloadedModels", {
								defaultValue: "Downloaded models",
							})}
						/>
						{disk ? <StorageBar disk={disk} modelsBytes={modelsBytes} /> : null}
						<div className="overflow-hidden rounded-lg border">
							{installedBySize.map(([name, model]) =>
								renderModelRow(name, {
									title:
										catalogEntryFor(name)?.name ??
										model.displayName ??
										model.name,
									section: "downloaded",
									details:
										catalogEntryFor(name) || model.displayName
											? t("localInstalledNamed", {
													defaultValue: "{{name}} · {{details}}",
													name: model.name,
													details: describeInstalled(model, t),
												})
											: describeInstalled(model, t),
								}),
							)}
						</div>
					</div>
				) : null}

				<p className="text-xs text-muted-foreground">
					{shownRuntime === "ollama"
						? t("localOllamaKeepAlive", {
								defaultValue:
									"Models loaded here stay in memory until you unload them. A model Ollama loads on its own, when a message arrives for it, is unloaded after a few minutes idle (configurable with OLLAMA_KEEP_ALIVE).",
							})
						: t("localLmStudioKeepAlive", {
								defaultValue:
									"Models loaded here stay in memory until you unload them. A model LM Studio loads on its own, when a message arrives for it, uses LM Studio's default context length and is unloaded after an hour idle.",
							})}{" "}
					{t("localServerUrlHint", {
						defaultValue:
							"The server URL can be changed under Provider → BYOK → {{name}}.",
						name: runtimeName,
					})}
				</p>
			</section>

			<LocalModelDetailsDialog
				contextWindow={detailsModel ? contextWindowFor(detailsModel) : 0}
				model={detailsModel}
				onOpenChange={(open) => {
					if (!open) setDetailsModel(undefined);
				}}
				running={detailsModel ? running.get(detailsModel) : undefined}
				runtime={shownRuntime}
				sizeBytes={
					detailsModel ? (installed.get(detailsModel)?.sizeBytes ?? 0) : 0
				}
			/>

			<AlertDialog
				onOpenChange={(open) => {
					if (!open) setPendingDelete(undefined);
				}}
				open={!!pendingDelete}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							{t("localDeleteTitle", {
								defaultValue: "Delete {{name}}?",
								name: pendingDelete?.name ?? "",
							})}
						</AlertDialogTitle>
						<AlertDialogDescription>
							{t("localDeleteBody", {
								defaultValue:
									"This frees {{size}} on your disk. You can download it again anytime.",
								size: formatGb(pendingDelete?.sizeBytes ?? 0),
							})}
							{deleteName === activeModel
								? t("localDeleteActive", {
										defaultValue:
											" Cline is set to use this model, so pick another one before your next message.",
									})
								: ""}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>
							{t("cancel", { defaultValue: "Cancel" })}
						</AlertDialogCancel>
						<AlertDialogAction
							className="bg-destructive text-white hover:bg-destructive/90"
							onClick={() => {
								if (deleteName) {
									void runAction(deleteName, "deleting", async () => {
										const args = { runtime: shownRuntime, model: deleteName };
										if (running.has(deleteName)) {
											await desktopClient.invoke("unload_local_model", args);
										}
										await desktopClient.invoke("delete_local_model", args);
									});
								}
							}}
						>
							{t("delete", { defaultValue: "Delete" })}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</PageFrame>
	);
}
