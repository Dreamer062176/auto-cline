function resolveMarketplaceCatalogUrl(): string {
	const explicit = process.env.CLINE_MARKETPLACE_CATALOG_URL?.trim();
	if (explicit) return explicit;
	const apiBase = process.env.CLINE_API_BASE_URL?.trim().replace(/\/+$/, "");
	return apiBase ? `${apiBase}/marketplace/catalog.json` : "";
}

export const dynamic = "force-static";

const EMPTY_MARKETPLACE_CATALOG = {
	version: 1,
	counts: {
		total: 0,
		plugins: 0,
		skills: 0,
		mcps: 0,
	},
	tags: [],
	entries: [],
};

export async function GET() {
	try {
		const catalogUrl = resolveMarketplaceCatalogUrl();
		if (!catalogUrl) {
			return Response.json(EMPTY_MARKETPLACE_CATALOG);
		}
		const response = await fetch(catalogUrl, {
			headers: { Accept: "application/json" },
		});
		if (!response.ok) {
			return Response.json({
				...EMPTY_MARKETPLACE_CATALOG,
				error:
					`Failed to fetch marketplace catalog: ${response.status} ${response.statusText}`.trim(),
			});
		}
		return Response.json(await response.json());
	} catch (error) {
		return Response.json({
			...EMPTY_MARKETPLACE_CATALOG,
			error:
				error instanceof Error
					? error.message
					: "Failed to fetch marketplace catalog",
		});
	}
}
