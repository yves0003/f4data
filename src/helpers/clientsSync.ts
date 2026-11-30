import * as vscode from "vscode";
import { readFile, writeFile, access } from "fs/promises";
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

// ── Continue : config.json ────────────────────────────────────────────────────
async function syncContinueJson(serverPath: string): Promise<void> {
  const configPath = join(homedir(), ".continue", "config.json");
  if (!(await fileExists(configPath))) {
    return;
  }
  const raw = await readFile(configPath, "utf-8");
  const config = JSON.parse(raw) as { mcpServers?: { name: string; command: string; args: string[] }[] };
  if (!config.mcpServers) {
    config.mcpServers = [];
  }
  const idx = config.mcpServers.findIndex((s) => s.name === "f4data");
  const entry = { name: "f4data", command: "node", args: [serverPath] };
  if (idx >= 0) {
    config.mcpServers[idx] = entry;
  } else {
    config.mcpServers.push(entry);
  }
  await writeFile(configPath, JSON.stringify(config, null, 2), "utf-8");
}

// ── Continue : config.yaml ────────────────────────────────────────────────────
async function syncContinueYaml(serverPath: string): Promise<void> {
  const configPath = join(homedir(), ".continue", "config.yaml");
  if (!(await fileExists(configPath))) {
    return;
  }
  let content = await readFile(configPath, "utf-8");
  const entry = `  - name: f4data\n    command: node\n    args:\n      - "${serverPath}"`;
  // Matches exactly the block this function itself writes below, so the
  // path can be self-healed on every activation (e.g. after an extension
  // update moves it to a new versioned install folder) without touching an
  // entry a user has hand-edited into a different shape.
  const ownEntryRe =
    /[ \t]*-[ \t]*name:[ \t]*["']?f4data["']?\n[ \t]*command:[ \t]*node\n[ \t]*args:\n[ \t]*-[ \t]*["'][^"'\n]*["'][ \t]*\n?/;
  if (ownEntryRe.test(content)) {
    content = content.replace(ownEntryRe, `${entry}\n`);
  } else if (
    content.includes("name: f4data") ||
    content.includes('name: "f4data"') ||
    content.includes("name: 'f4data'")
  ) {
    // An "f4data" entry exists but not in the shape we write ourselves
    // (hand-edited) — leave it alone rather than risk a duplicate.
    return;
  } else if (content.includes("mcpServers:")) {
    content = content.replace("mcpServers:", `mcpServers:\n${entry}`);
  } else {
    content = content.trimEnd() + `\n\nmcpServers:\n${entry}\n`;
  }
  await writeFile(configPath, content, "utf-8");
}

// ── VS Code Copilot : user settings ──────────────────────────────────────────
async function syncCopilot(serverPath: string): Promise<void> {
  const mcpConfig = vscode.workspace.getConfiguration("mcp");
  const servers = mcpConfig.get<Record<string, unknown>>("servers") ?? {};
  const entry = { type: "stdio", command: "node", args: [serverPath] };
  // Self-heal the path on every activation (e.g. after an extension update
  // moves it) instead of only ever writing it once — but skip the write
  // when nothing actually changed.
  if (JSON.stringify(servers["f4data"]) === JSON.stringify(entry)) {
    return;
  }
  servers["f4data"] = entry;
  await mcpConfig.update("servers", servers, vscode.ConfigurationTarget.Global);
}

// ── Entry point ───────────────────────────────────────────────────────────────
// `serverPath` should be the stable ~/.f4data/mcp-server.mjs path resolved
// by syncMcpServer (contextCliSync.ts), not the extension's own versioned
// install path — the latter is recreated under a new folder name on every
// update, which is exactly what self-healing the client configs here would
// otherwise be needed to work around.
export async function syncClientsConfig(serverPath: string): Promise<void> {
  await Promise.allSettled([
    syncContinueJson(serverPath).catch(() => {}),
    syncContinueYaml(serverPath).catch(() => {}),
    syncCopilot(serverPath).catch(() => {}),
  ]);
}