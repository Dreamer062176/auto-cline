"use client";

import { Loader2, LogIn } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
	WindowTitleBar,
	WindowTitleBarProvider,
} from "@/components/window-title-bar";
import { useAccount } from "@/contexts/account-context";
import { useClineSignIn } from "@/hooks/use-cline-sign-in";
import { useOAuthUserCode } from "@/hooks/use-oauth-user-code";
import { invalidateProviderCatalogCache } from "@/lib/provider-catalog-cache";

/**
 * The desktop shell stays unmounted until the account lookup confirms a
 * signed-in user. A cached identity is not enough: the first refresh has to
 * succeed, and signing out clears the user and returns here.
 */
export function RequireClineLogin({ children }: { children: ReactNode }) {
	const { t } = useTranslation("common");
	const { user, accountReady, accountVerified, refreshAccount } = useAccount();
	const { signIn, cancelSignIn, signingIn, cancelling, error } = useClineSignIn({
		onSuccess: async () => {
			const verifiedUser = await refreshAccount();
			if (!verifiedUser) {
				throw new Error(
					t("signInVerificationFailed", {
						defaultValue:
							"Sign-in completed, but account verification failed. Please try again.",
					}),
				);
			}
		},
		onSettled: () => {
			invalidateProviderCatalogCache();
		},
	});
	const userCode = useOAuthUserCode(signingIn);

	if (accountReady && accountVerified && user) {
		return children;
	}

	return (
		<main className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-background p-6 text-center text-foreground">
			<WindowTitleBarProvider contentEnabled={false}>
				<WindowTitleBar
					className="absolute inset-x-0 top-0"
					hostContent={false}
				/>
			</WindowTitleBarProvider>
			<div className="flex w-full max-w-md flex-col items-center gap-4">
				{accountReady ? (
					<>
						<h1 className="text-xl font-medium">
							{t("signInRequiredTitle", { defaultValue: "Sign in to continue" })}
						</h1>
						<p className="text-sm text-muted-foreground">
							{t("signInRequiredBody", {
								defaultValue:
									"Sign in with your account before entering the workspace. The browser opens the login page, and this window continues after it finishes.",
							})}
						</p>
						<div className="flex gap-2">
							<Button disabled={signingIn} onClick={() => void signIn()} type="button">
								{signingIn ? (
									<Loader2 className="size-4 animate-spin" />
								) : (
									<LogIn className="size-4" />
								)}
								{signingIn
									? t("signingIn", { defaultValue: "Signing in…" })
									: t("signIn", { defaultValue: "Sign in" })}
							</Button>
							{signingIn ? (
								<Button
									disabled={cancelling}
									onClick={() => void cancelSignIn()}
									type="button"
									variant="outline"
								>
									{t("cancel", { defaultValue: "Cancel" })}
								</Button>
							) : null}
						</div>
						{signingIn && userCode ? (
							<div className="rounded-md border border-border bg-muted/50 px-4 py-2 text-sm">
								<p className="text-xs text-muted-foreground">
									{t("deviceCodeLabel", {
										defaultValue: "Confirmation code",
									})}
								</p>
								<p className="font-mono text-base font-semibold tracking-widest">
									{userCode}
								</p>
							</div>
						) : null}
						{error ? (
							<p className="text-sm text-destructive" role="alert">
								{error}
							</p>
						) : null}
					</>
				) : (
					<>
						<Loader2
							aria-hidden="true"
							className="size-6 animate-spin text-muted-foreground"
						/>
						<output className="text-sm text-muted-foreground">
							{t("checkingSignIn", { defaultValue: "Checking sign-in…" })}
						</output>
					</>
				)}
			</div>
		</main>
	);
}
