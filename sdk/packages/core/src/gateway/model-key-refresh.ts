/**
 * Model-key refresh bridge for the decoupled per-key wallet (checklist item 9).
 *
 * A model request that fails with 401/403 means the gateway-issued sk- was
 * rotated or revoked by an administrator — it is NOT a signal that the account
 * login is invalid. Only the account JWT expiring (a refresh that itself fails)
 * may log a user out. So the runtime auth-retry path must re-resolve the model
 * credential from the host's credential service instead of falling back to the
 * account token.
 *
 * The credential service lives in each host (VS Code / CLI / desktop), so core
 * receives the re-resolve action through an injectable handler rather than
 * importing the gateway layer. Hosts register a handler that invalidates the
 * cached wallet and re-injects a fresh sk- into providers.json, returning true
 * when a usable key was written so the runtime can retry the failed run.
 */

export type GatewayModelKeyRefreshHandler = (
	providerId: string,
) => Promise<boolean>;

let refreshHandler: GatewayModelKeyRefreshHandler | undefined;

export function setGatewayModelKeyRefreshHandler(
	handler: GatewayModelKeyRefreshHandler | undefined,
): void {
	refreshHandler = handler;
}

/**
 * Ask the host to re-resolve the model key for a decoupled provider. Never
 * throws: a missing handler or a failed re-resolve simply reports `false` so
 * the caller leaves the current connection untouched (and the account login
 * intact).
 */
export async function refreshGatewayModelKey(
	providerId: string,
): Promise<boolean> {
	if (!refreshHandler) return false;
	try {
		return await refreshHandler(providerId);
	} catch {
		return false;
	}
}

export function resetGatewayModelKeyRefreshHandlerForTests(): void {
	refreshHandler = undefined;
}
