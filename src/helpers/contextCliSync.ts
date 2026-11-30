import { readFile, writeFile, mkdir, copyFile, access } from "fs/promises";
import { join } from "path";
import { homedir } from "os";

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

// Copies a bundled, dependency-free file out of the extension's own
// (versioned, re-created on every update) install folder into the stable
// ~/.f4data/ directory — the same one where dictionaries.json already
// lives (mcpSync.ts) — so anything that references it (a Skill/rule/
// AGENTS.md, or an MCP client's config) never needs to change across
// extension updates. Re-copies only when the extension version changed, so
// normal activations are a cheap no-op (one file stat + one file read).
// Returns the stable destination path, or undefined if the source wasn't
// there to copy (e.g. a dev build that skipped the matching `npm run
// build:*` step) — callers fall back to the live extension path in that case.
async function syncStableFile(
  extensionPath: string,
  extensionVersion: string,
  sourceParts: string[],
  destName: string,
  versionMarkerName: string
): Promise<string | undefined> {
  const dir = join(homedir(), ".f4data");
  const dest = join(dir, destName);
  try {
    await mkdir(dir, { recursive: true });

    const versionMarker = join(dir, versionMarkerName);
    const installedVersion = (await fileExists(versionMarker))
      ? (await readFile(versionMarker, "utf-8")).trim()
      : "";

    if (installedVersion === extensionVersion && (await fileExists(dest))) {
      return dest;
    }

    const source = join(extensionPath, ...sourceParts);
    if (!(await fileExists(source))) {
      return undefined;
    }

    await copyFile(source, dest);
    await writeFile(versionMarker, extensionVersion, "utf-8");
    return dest;
  } catch {
    // silent — never break the extension
    return (await fileExists(dest)) ? dest : undefined;
  }
}

export async function syncContextCli(
  extensionPath: string,
  extensionVersion: string
): Promise<void> {
  await syncStableFile(
    extensionPath,
    extensionVersion,
    ["packages", "mcp-server", "dist", "context.cjs"],
    "context.cjs",
    "context.version"
  );
}

// The ".mjs" extension (rather than ".js") is required here: dist/index.js
// is an ESM bundle (packages/mcp-server/package.json sets "type": "module"),
// and once copied out to ~/.f4data/ there's no package.json left nearby to
// tell Node that — a plain ".js" file would default to being parsed as
// CommonJS and fail on the bundle's import/export syntax.
export async function syncMcpServer(
  extensionPath: string,
  extensionVersion: string
): Promise<string | undefined> {
  return syncStableFile(
    extensionPath,
    extensionVersion,
    ["packages", "mcp-server", "dist", "index.js"],
    "mcp-server.mjs",
    "mcp-server.version"
  );
}
