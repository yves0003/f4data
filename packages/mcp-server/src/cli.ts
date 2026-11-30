#!/usr/bin/env node
import { stat, mkdir, writeFile } from "fs/promises";
import { dirname, resolve, join } from "path";
import { homedir } from "os";
import { loadDictionaries, listRdFilePaths } from "./dictionary.js";
import { buildKnowledgeBaseMarkdown } from "./context.js";

// ── CLI ──────────────────────────────────────────────────────────────────────
// Usage:
//   node context.cjs generate-context [--out <file>] [--path <dir|file> ...] [--force]
//
// Reads every dictionary registered for this machine (~/.f4data/dictionaries.json,
// maintained by the f4data VS Code extension) plus any --path given explicitly,
// parses the .rd files and writes a single self-contained markdown knowledge
// base to --out (default: ~/.f4data/knowledge_base.md — same directory as
// dictionaries.json and this script itself, so the whole setup is machine-global
// and works from any project without per-project files).
//
// Safe to call defensively: if --out already exists and is newer than every
// source .rd file, it exits without rewriting anything unless --force is passed.
// This is what lets a Skill call it on every turn without worrying about cost.

type Args = { out: string; paths: string[]; force: boolean };

function parseArgs(argv: string[]): Args {
  const paths: string[] = [];
  let out = join(homedir(), ".f4data", "knowledge_base.md");
  let force = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === "--path" || arg === "-p") && argv[i + 1]) {
      paths.push(argv[++i]);
    } else if (arg === "--out" || arg === "-o") {
      out = resolve(argv[++i]);
    } else if (arg === "--force" || arg === "-f") {
      force = true;
    }
  }
  return { out, paths, force };
}

async function mtimeOf(path: string): Promise<number | null> {
  const info = await stat(path).catch(() => null);
  return info ? info.mtimeMs : null;
}

async function isUpToDate(out: string, sourcePaths: string[]): Promise<boolean> {
  const outMtime = await mtimeOf(out);
  if (outMtime === null) return false;

  for (const src of sourcePaths) {
    const srcMtime = await mtimeOf(src);
    if (srcMtime === null || srcMtime > outMtime) return false;
  }
  return true;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);

  if (command !== "generate-context") {
    process.stderr.write(
      "Usage: f4data-context generate-context [--out <file>] [--path <dir|file> ...] [--force]\n",
    );
    process.exit(command ? 1 : 0);
    return;
  }

  const { out, paths, force } = parseArgs(rest);

  const sourcePaths = await listRdFilePaths(paths);

  if (!force && (await isUpToDate(out, sourcePaths))) {
    process.stderr.write(
      `f4data-context: ${out} is already up to date — nothing to do (use --force to regenerate anyway).\n`,
    );
    return;
  }

  const dicts = await loadDictionaries(paths);
  const content = buildKnowledgeBaseMarkdown(dicts);

  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, content, "utf-8");

  process.stderr.write(
    dicts.length === 0
      ? `f4data-context: wrote ${out} — no dictionary found, add one via the f4data VS Code extension.\n`
      : `f4data-context: wrote ${out} from ${dicts.length} dictionar${dicts.length === 1 ? "y" : "ies"} (${dicts.map((d) => d.label).join(", ")}).\n`,
  );
}

main().catch((err) => {
  process.stderr.write(`f4data-context fatal error: ${err}\n`);
  process.exit(1);
});
