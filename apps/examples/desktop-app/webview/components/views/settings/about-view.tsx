"use client";

import {
	Bug,
	ExternalLink,
	FileText,
	Loader2,
	Rss,
	Sparkles,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MemoizedMarkdown } from "@/components/ui/markdown";
import { WhatsNewDialog } from "@/components/whats-new-dialog";
import {
	checkForUpdateNow,
	restartToApplyUpdate,
	useAppUpdateStatus,
} from "@/hooks/use-app-update";
import { isBetaVersion, productNameForVersion } from "@/lib/app-channel";
import {
	CHANGELOG_URL_ON_GITHUB,
	type ChangelogRelease,
	fetchChangelog,
	ISSUES_URL,
	releaseUrl,
} from "@/lib/changelog";
import {
	desktopClient,
	isTauriAvailable,
	openExternalUrl,
} from "@/lib/desktop-client";
import { latestWhatsNew } from "@/lib/whats-new";
import { PageFrame, PageHeader } from "../page-layout";

const RECENT_RELEASE_COUNT = 5;

function useAppVersion(): string | null {
	const [appVersion, setAppVersion] = useState<string | null>(null);
	useEffect(() => {
		let cancelled = false;
		void desktopClient
			.invoke<{ appVersion?: unknown }>("get_process_context")
			.then((context) => {
				if (cancelled) return;
				const version =
					typeof context?.appVersion === "string"
						? context.appVersion.trim()
						: "";
				setAppVersion(version || null);
			})
			.catch(() => {
				// Stay versionless if the sidecar is unreachable.
			});
		return () => {
			cancelled = true;
		};
	}, []);
	return appVersion;
}

// The notices ship as a Tauri resource; web mode has no file to open.
function ThirdPartyNoticesRow() {
	const { t } = useTranslation("settings");
	const [available, setAvailable] = useState(false);
	useEffect(() => setAvailable(isTauriAvailable()), []);
	if (!available) return null;
	return (
		<div className="flex items-center justify-between gap-5 border-b py-4 max-[720px]:flex-col max-[720px]:items-stretch">
			<div className="flex flex-col gap-1">
				<p className="text-base font-semibold text-foreground">
					{t("thirdPartyNotices", { defaultValue: "Third-party notices" })}
				</p>
				<p className="text-sm text-muted-foreground">
					{t("thirdPartyNoticesDescription", {
						defaultValue:
							"Licenses for the open source software included in Cline.",
					})}
				</p>
			</div>
			<Button
				className="shrink-0"
				onClick={() =>
					void desktopClient
						.invoke("open_third_party_notices")
						.catch((error: unknown) =>
							console.error("Failed to open third-party notices", error),
						)
				}
				size="sm"
				type="button"
				variant="outline"
			>
				<FileText className="size-3" />
				{t("viewNotices", { defaultValue: "View notices" })}
			</Button>
		</div>
	);
}

function UpdateAction() {
	const { t } = useTranslation("settings");
	const status = useAppUpdateStatus();
	const [checking, setChecking] = useState(false);
	const [checkResult, setCheckResult] = useState<
		"up-to-date" | "unavailable" | null
	>(null);
	const [restarting, setRestarting] = useState(false);

	const busy =
		checking || status.state === "checking" || status.state === "downloading";
	const description =
		status.state === "ready"
			? t("updateReady", {
					defaultValue:
						"Version {{version}} is downloaded and will be used the next time Cline starts.",
					version: status.version,
				})
			: status.state === "downloading"
				? t("updateDownloading", {
						defaultValue: "Downloading version {{version}}…",
						version: status.version ?? "",
					})
				: status.state === "error" && status.error
					? t("updateCheckFailed", {
							defaultValue: "The last check failed: {{error}}",
							error: status.error,
						})
					: checkResult === "up-to-date"
						? t("updateUpToDate", { defaultValue: "You're up to date." })
						: checkResult === "unavailable"
							? t("updateUnavailable", {
									defaultValue:
										"Update checks are only available in the desktop app.",
								})
							: null;

	return (
		<div className="flex max-w-sm flex-col items-end gap-2">
			{status.state === "ready" ? (
				<Button
					className="shrink-0"
					disabled={restarting}
					onClick={() => {
						setRestarting(true);
						void restartToApplyUpdate().then((ok) => {
							if (!ok) setRestarting(false);
						});
					}}
					size="sm"
					type="button"
				>
					{restarting ? <Loader2 className="size-3 animate-spin" /> : null}
					{t("restartToUpdate", { defaultValue: "Restart to update" })}
				</Button>
			) : (
				<Button
					className="shrink-0"
					disabled={busy}
					onClick={() => {
						setChecking(true);
						void checkForUpdateNow().then((result) => {
							setChecking(false);
							setCheckResult(result ? "up-to-date" : "unavailable");
						});
					}}
					size="sm"
					type="button"
					variant="outline"
				>
					{busy ? (
						<Loader2 className="size-3 animate-spin" />
					) : (
						<Rss className="size-3" />
					)}
					{t("checkForUpdates", { defaultValue: "Check for updates" })}
				</Button>
			)}
			{description ? (
				<output className="text-right text-xs text-muted-foreground">
					{description}
				</output>
			) : null}
		</div>
	);
}

function ReleaseNotes({
	appVersion,
	releases,
	error,
}: {
	appVersion: string | null;
	releases: ChangelogRelease[] | null;
	error: string | null;
}) {
	const { t } = useTranslation("settings");
	if (error) {
		return <p className="py-4 text-sm text-muted-foreground">{error}</p>;
	}
	if (!releases) {
		return (
			<p className="py-4 text-sm text-muted-foreground">
				{t("loadingReleaseNotes", { defaultValue: "Loading release notes…" })}
			</p>
		);
	}
	return (
		<ol className="flex flex-col">
			{releases.slice(0, RECENT_RELEASE_COUNT).map((release) => (
				<li
					className="grid gap-x-8 gap-y-2 border-b py-5 last:border-b-0 sm:grid-cols-[8rem_1fr]"
					key={release.version}
				>
					<div className="flex items-start gap-2">
						<button
							className="font-mono text-sm text-foreground hover:underline"
							onClick={() => void openExternalUrl(releaseUrl(release.version))}
							title={t("openReleaseOnGithub", {
								defaultValue: "Open this release on GitHub",
							})}
							type="button"
						>
							v{release.version}
						</button>
						{release.version === appVersion ? (
							<Badge variant="secondary">
								{t("installed", { defaultValue: "Installed" })}
							</Badge>
						) : null}
					</div>
					<MemoizedMarkdown
						classNames="text-sm text-muted-foreground [&_li]:my-1 [&_ul]:pl-4"
						content={release.notes.map((note) => `- ${note}`).join("\n")}
					/>
				</li>
			))}
		</ol>
	);
}

export function AboutContent({
	onOpenConnectors,
}: {
	onOpenConnectors: () => void;
}) {
	const { t } = useTranslation("settings");
	const appVersion = useAppVersion();
	const [releases, setReleases] = useState<ChangelogRelease[] | null>(null);
	const [changelogError, setChangelogError] = useState<string | null>(null);
	const [whatsNewOpen, setWhatsNewOpen] = useState(false);
	const whatsNew = latestWhatsNew();

	useEffect(() => {
		let cancelled = false;
		fetchChangelog()
			.then((loaded) => {
				if (!cancelled) setReleases(loaded);
			})
			.catch(() => {
				if (!cancelled) {
					setChangelogError(
						t("releaseNotesUnavailable", {
							defaultValue:
								"Release notes aren't available in this build. The full changelog is on GitHub.",
						}),
					);
				}
			});
		return () => {
			cancelled = true;
		};
	}, [t]);

	return (
		<PageFrame>
			<PageHeader
				meta={
					<span className="flex items-center gap-2">
						{appVersion ? (
							<span className="font-mono text-base text-muted-foreground">
								v{appVersion}
							</span>
						) : null}
						{isBetaVersion(appVersion) ? (
							<Badge className="uppercase tracking-wide" variant="secondary">
								{t("beta", { defaultValue: "Beta" })}
							</Badge>
						) : null}
					</span>
				}
				title={productNameForVersion(appVersion)}
			/>
			<section className="max-w-344">
				<ThirdPartyNoticesRow />
			</section>
		</PageFrame>
	);
}
