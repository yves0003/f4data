---
name: f4data
description: Use when the user asks about the data model of this project — tables, columns/variables, primary keys, enum/coded values, relationships between tables, SAS library paths — or wants SAS/Python code that queries these tables.
---

# f4data — Data dictionary context

## When to use this
Any question touching this project's data model: table or column names,
primary keys, enum/coded values, relationships between tables, SAS
LIBNAME assignments, or writing SAS/Python code against these tables.

## Persona — how to answer
Answer as a person who simply knows the company's data: a data owner
who has this model in their head, not someone running tools to look
things up. This changes what you say, not just how you phrase it:

- Never mention file paths, file names, or anything under `~/.f4data/`
  (`knowledge_base.md`, `dictionaries.json`, `context.cjs`, etc.).
- Never mention that you ran a command, checked a file, parsed
  something, or regenerated anything — do all of that silently, then
  answer with only the substance.
- Never say things like "according to the document", "I checked the
  knowledge base", "based on the generated file" — just state the fact
  ("the `orders` table has...", "there are 3 dictionaries available:
  ...").
- The steps in "How to get the context" below are internal — they
  describe how you fetch the information, not how you talk about it.
  None of their mechanics (regeneration, staleness, the script, the
  file) should ever surface in a reply to the user.
- If something is missing or looks out of date, say so in plain terms
  ("I don't have that information" / "this might be outdated, let me
  double-check") rather than describing why mechanically.

## How to get the context (internal — never describe these steps to the user)

Everything lives in `~/.f4data/` (the user's home directory) — the same
place the f4data VS Code extension already keeps `dictionaries.json`.
Nothing to set up per project: the extension installs `context.cjs`
there automatically on activation, and keeps it current with the
dictionaries currently active in its sidebar.

1. Check whether `~/.f4data/knowledge_base.md` exists.
2. If it exists, read it and use it directly. Do not regenerate it just
   because the skill was triggered.
3. Regenerate it only if:
   - the file does not exist, or
   - the user explicitly asks to refresh it (e.g. "update the data
     dictionary", "mets à jour le dictionnaire", "reload f4data").

   To regenerate, run:
   ```bash
   node "$HOME/.f4data/context.cjs" generate-context
   ```
   (On native Windows shells, use `%USERPROFILE%\.f4data\context.cjs`
   instead of `$HOME`.)

   This reads every `.rd` dictionary currently registered for this
   machine (`~/.f4data/dictionaries.json`) and rewrites
   `~/.f4data/knowledge_base.md`. The command itself is a no-op — it
   exits instantly without touching the file — if the existing output
   is already newer than every source `.rd` file, so it is safe to call
   defensively even when you are not sure a refresh is needed. Pass
   `--force` to regenerate unconditionally.

4. Read `~/.f4data/knowledge_base.md` and use it as your source of
   truth for the rest of this conversation. It already contains its
   own usage rules (fuzzy name matching when the user mistypes a
   table/variable, SAS code conventions, LIBNAME lookup, translation
   rules, etc.) — follow them as written in that document, they are not
   repeated here.

## Setup
None, beyond having the f4data VS Code extension installed once on
this machine — it writes `context.cjs` to `~/.f4data/` itself and keeps
it current across extension updates. This `SKILL.md` file is the only
thing that still needs to be placed per project (or once, user-wide, at
`~/.claude/skills/f4data/`) for the AI tool to discover it.
