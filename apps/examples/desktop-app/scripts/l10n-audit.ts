/**
 * Lists leftover English UI literals under webview/components.
 * Run from apps/examples/desktop-app: `bun run scripts/l10n-audit.ts`
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(import.meta.dir, "../webview/components");
const attr = /\b(?:aria-label|title|placeholder)="([^"{][^"]*)"/g;
const jsxText = />\s*([A-Z][^<{]{2,80})</g;

function walk(directory: string): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(directory)) {
		const path = join(directory, entry);
		if (statSync(path).isDirectory()) {
			files.push(...walk(path));
			continue;
		}
		if (path.endsWith(".tsx") && !path.endsWith(".test.tsx")) {
			files.push(path);
		}
	}
	return files;
}

const findings: string[] = [];
for (const file of walk(root)) {
	const source = readFileSync(file, "utf8");
	const label = relative(join(import.meta.dir, ".."), file).replaceAll("\\", "/");
	for (const pattern of [attr, jsxText]) {
		pattern.lastIndex = 0;
		for (const match of source.matchAll(pattern)) {
			const text = match[1]?.trim();
			if (!text || !/[A-Za-z]/.test(text)) continue;
			findings.push(`${label}: ${text}`);
		}
	}
}

console.log(findings.join("\n"));
console.error(`\n${findings.length} leftover English literals`);
