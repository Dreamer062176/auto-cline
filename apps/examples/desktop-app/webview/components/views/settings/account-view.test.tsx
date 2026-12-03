// @vitest-environment jsdom

import { getClineEnvironmentConfig } from "@cline/shared/browser";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountView } from "./account-view";

const { invoke, openExternalUrl } = vi.hoisted(() => ({
	invoke: vi.fn(),
	openExternalUrl: vi.fn(),
}));
vi.mock("@/lib/desktop-client", () => ({
	desktopClient: { invoke, subscribe: vi.fn(() => () => {}) },
	openExternalUrl,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	invoke.mockReset();
	openExternalUrl.mockReset();
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
	vi.restoreAllMocks();
});

describe("AccountView usage table", () => {
	it("keeps the account view read-only with a static admin notice (checklist #12)", async () => {
		invoke.mockImplementation(
			async (_command: string, args?: Record<string, unknown>) => {
				switch (args?.operation) {
					case "fetchMe":
						return {
							id: "user-1",
							email: "beatrix@cline.bot",
							displayName: "Beatrix",
							createdAt: "2024-01-01T00:00:00Z",
							updatedAt: "2024-01-01T00:00:00Z",
							organizations: [],
						};
					case "fetchBalance":
						return { balance: 5_000_000 };
					case "fetchUserOrganizations":
						return [];
					case "fetchUsageTransactionsWithMeta":
						return { items: [] };
					default:
						return {};
				}
			},
		);

		await act(async () => {
			root.render(<AccountView />);
		});
		await vi.waitFor(() => {
			expect(container.textContent).toContain("Beatrix");
		});

		// Read-only account view (checklist #12): the overview balance card shows a
		// static admin-allocated notice and the dead app.cline.bot billing /
		// dashboard jumps are gone.
		expect(container.textContent).toContain(
			"Credits are allocated by your administrator",
		);
		expect(
			Array.from(container.querySelectorAll("button")).some(
				(button) => button.textContent?.trim() === "See More",
			),
		).toBe(false);
		expect(openExternalUrl).not.toHaveBeenCalledWith(
			expect.stringContaining("app.cline.bot/dashboard"),
		);
	});

	it("shows an unavailable notice instead of an empty list when usage is degraded (#10)", async () => {
		invoke.mockImplementation(
			async (_command: string, args?: Record<string, unknown>) => {
				switch (args?.operation) {
					case "fetchMe":
						return {
							id: "user-1",
							email: "beatrix@cline.bot",
							displayName: "Beatrix",
							createdAt: "2024-01-01T00:00:00Z",
							updatedAt: "2024-01-01T00:00:00Z",
							organizations: [],
						};
					case "fetchBalance":
						return { balance: 5_000_000 };
					case "fetchUserOrganizations":
						return [];
					case "fetchUsageTransactionsWithMeta":
						return { items: [], degraded: true };
					default:
						return {};
				}
			},
		);

		await act(async () => {
			root.render(<AccountView />);
		});
		await vi.waitFor(() => {
			expect(container.textContent).toContain("Beatrix");
		});

		const usageTab = Array.from(container.querySelectorAll("button")).find(
			(button) => button.textContent === "usage",
		);
		await act(async () => usageTab?.click());

		await vi.waitFor(() => {
			expect(container.textContent).toContain("temporarily unavailable");
			expect(container.textContent).not.toContain("No usage transactions yet.");
		});
	});
});

describe("AccountView signed-out state", () => {
	it("recovers from a failed cancel and restores Sign in without reloading the overview", async () => {
		let rejectLogin!: (error: Error) => void;
		let failCancel = true;
		invoke.mockImplementation(async (command) => {
			if (command === "run_provider_oauth_login") {
				return await new Promise((_, reject) => {
					rejectLogin = reject;
				});
			}
			if (command === "cancel_provider_oauth_login") {
				if (failCancel) {
					failCancel = false;
					throw new Error("Connection unavailable");
				}
				rejectLogin(new Error("Sign-in cancelled"));
				return { cancelled: true };
			}
			return { signedIn: false, code: "ACCOUNT_NOT_AUTHENTICATED" };
		});
		await act(async () => root.render(<AccountView />));
		const button = (label: string) => {
			const found = Array.from(container.querySelectorAll("button")).find(
				(button) => button.textContent === label,
			);
			if (!found) throw new Error(`Missing button: ${label}`);
			return found;
		};
		await act(async () => button("Sign in").click());
		expect(button("Signing in").disabled).toBe(true);
		expect(container.textContent).not.toContain("Create account");
		await act(async () => button("Cancel").click());
		expect(container.textContent).toContain("Could not cancel sign-in");
		expect(button("Signing in").disabled).toBe(true);
		expect(button("Cancel").disabled).toBe(false);
		await act(async () => button("Cancel").click());
		expect(container.textContent).not.toContain("Could not cancel sign-in");
		expect(button("Sign in").disabled).toBe(false);
		expect(container.textContent).not.toContain("Create account");
		expect(container.textContent).not.toContain("Sign-in cancelled");
		expect(
			invoke.mock.calls.filter(([command]) => command === "cline_account"),
		).toHaveLength(1);
	});

	it("renders the sign-in prompt from the typed result and stops fetching account data", async () => {
		invoke.mockResolvedValue({
			signedIn: false,
			code: "ACCOUNT_NOT_AUTHENTICATED",
		});

		await act(async () => {
			root.render(<AccountView />);
		});

		await vi.waitFor(() => {
			expect(container.textContent).toContain("Sign in to Solis");
		});
		expect(container.textContent).not.toContain(
			"No Cline account auth token found",
		);
		// The auth state gates the rest of the overview: signed out means the
		// balance/organization commands are never fired.
		const accountCalls = invoke.mock.calls.filter(
			([command]) => command === "cline_account",
		);
		expect(accountCalls).toEqual([
			["cline_account", { action: "clineAccount", operation: "fetchMe" }],
		]);
	});

	it("signs out when the organization balance fetch reports the typed signed-out result", async () => {
		// The token can expire between the initial account fetches and the
		// organization-balance fetch; the typed result must sign the view out
		// rather than being coerced into a signed-in view with no balance.
		invoke.mockImplementation(
			async (_command: string, args?: Record<string, unknown>) => {
				switch (args?.operation) {
					case "fetchMe":
						return {
							id: "user-1",
							email: "beatrix@cline.bot",
							displayName: "Beatrix",
							createdAt: "2024-01-01T00:00:00Z",
							updatedAt: "2024-01-01T00:00:00Z",
							organizations: [],
						};
					case "fetchBalance":
						return { balance: 5_000_000 };
					case "fetchUserOrganizations":
						return [
							{
								organizationId: "org-1",
								name: "Cline",
								active: true,
								roles: ["member"],
							},
						];
					case "fetchOrganizationBalance":
						return { signedIn: false, code: "ACCOUNT_NOT_AUTHENTICATED" };
					default:
						return {};
				}
			},
		);

		await act(async () => {
			root.render(<AccountView />);
		});

		await vi.waitFor(() => {
			expect(container.textContent).toContain("Sign in to Solis");
		});
		expect(container.textContent).not.toContain("Beatrix");
	});

	it("renders account data when the session is signed in", async () => {
		invoke.mockImplementation(
			async (_command: string, args?: Record<string, unknown>) => {
				switch (args?.operation) {
					case "fetchMe":
						return {
							id: "user-1",
							email: "beatrix@cline.bot",
							displayName: "Beatrix",
							createdAt: "2024-01-01T00:00:00Z",
							updatedAt: "2024-01-01T00:00:00Z",
							organizations: [],
						};
					case "fetchBalance":
						return { balance: 5_000_000 };
					case "fetchUserOrganizations":
						return [];
					default:
						return {};
				}
			},
		);

		await act(async () => {
			root.render(<AccountView />);
		});

		await vi.waitFor(() => {
			expect(container.textContent).toContain("Beatrix");
		});
		expect(container.textContent).not.toContain("Sign in to Cline");
	});
});

describe("AccountView privacy settings", () => {
	async function renderSignedIn(dataPrivacyPath?: string) {
		invoke.mockImplementation(
			async (_command: string, args?: Record<string, unknown>) => {
				switch (args?.operation) {
					case "fetchMe":
						return {
							id: "user-1",
							email: "beatrix@cline.bot",
							displayName: "Beatrix",
							createdAt: "2024-01-01T00:00:00Z",
							updatedAt: "2024-01-01T00:00:00Z",
							organizations: [],
							dataPrivacyPath,
						};
					case "fetchBalance":
						return { balance: 5_000_000 };
					case "fetchUserOrganizations":
						return [];
					default:
						return {};
				}
			},
		);
		await act(async () => {
			root.render(<AccountView />);
		});
		await vi.waitFor(() => {
			expect(container.textContent).toContain("Beatrix");
		});
		return container.querySelector<HTMLButtonElement>(
			'button[title="Privacy settings"]',
		);
	}

	it("opens the privacy settings path on the Cline web app", async () => {
		const button = await renderSignedIn("/dashboard/account?tab=privacy");

		await act(async () => button?.click());

		// The privacy path resolves against the deployment app base URL, which is
		// the self-hosted auth-server in the decoupled build (not app.cline.bot).
		const { appBaseUrl } = getClineEnvironmentConfig();
		expect(openExternalUrl).toHaveBeenCalledWith(
			`${appBaseUrl.replace(/\/+$/, "")}/dashboard/account?tab=privacy`,
		);
	});

	it("hides the button when the account has no privacy settings path", async () => {
		expect(await renderSignedIn(undefined)).toBeNull();
	});

	it("renders the balance in USD dividing the micro-USD value exactly once (#11)", async () => {
		// 1_234_567 micro-USD must show as $1.23 (single /1e6), never $0.00
		// (double divide) nor $1,234,567 (no divide). Guards the /1e6 contract.
		invoke.mockImplementation(
			async (_command: string, args?: Record<string, unknown>) => {
				switch (args?.operation) {
					case "fetchMe":
						return {
							id: "user-1",
							email: "beatrix@cline.bot",
							displayName: "Beatrix",
							createdAt: "2024-01-01T00:00:00Z",
							updatedAt: "2024-01-01T00:00:00Z",
							organizations: [],
						};
					case "fetchBalance":
						return { balance: 1_234_567 };
					case "fetchUserOrganizations":
						return [];
					case "fetchUsageTransactionsWithMeta":
						return { items: [] };
					default:
						return {};
				}
			},
		);

		await act(async () => {
			root.render(<AccountView />);
		});

		await vi.waitFor(() => {
			expect(container.textContent).toContain("$1.23");
		});
		expect(container.textContent).not.toContain("$0.00");
	});
});
