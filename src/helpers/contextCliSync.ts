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

// Installs the bundled, dependency-free context.cjs CLI into ~/.f4data/ —
// the same directory where dictionaries.json already lives (mcpSync.ts) —
// so any Skill/rule/AGENTS.md on this machine can call it without any
// per-project setup. Re-copies only when the extension version changed,
// so normal activations are a cheap no-op (one file stat + one file read).
export async function syncContextCli(
  extensionPath: string,
  extensionVersion: string
): Promise<void> {
  try {
    const dir = join(homedir(), ".f4data");
    await mkdir(dir, { recursive: true });

    const versionMarker = join(dir, "context.version");
    const installedVersion = (await fileExists(versionMarker))
      ? (await readFile(versionMarker, "utf-8")).trim()
      : "";

    if (installedVersion === extensionVersion) {
      return;
    }

    const source = join(
      extensionPath,
      "packages",
      "mcp-server",
      "dist",
      "context.cjs"
    );
    if (!(await fileExists(source))) {
      // Dev build without `npm run build:cli` — don't break activation.
      return;
    }

    await copyFile(source, join(dir, "context.cjs"));
    await writeFile(versionMarker, extensionVersion, "utf-8");
  } catch {
    // silent — never break the extension
  }
}
