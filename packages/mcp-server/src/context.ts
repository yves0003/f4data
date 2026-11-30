import { existsSync } from "fs";
import { dirname, join } from "path";
import type { LoadedDictionary } from "./dictionary.js";

// ── Shared text builder ────────────────────────────────────────────────────────
// Single source of truth for the generated knowledge base text, used by the
// MCP server (index.ts, as server "instructions"), the standalone CLI
// (cli.ts, to write knowledge_base.md for a Skill/AGENTS.md/rules file in any
// AI coding tool) — and ported from src/helpers/knowledgeBase.ts, which the
// f4data VS Code extension's "Generate Context" button uses, so all three
// entry points now produce the exact same markdown format.

// A variable name containing a space (e.g. 'test id') must be quoted in the
// .rd syntax, and that raw quoting is kept all the way through the data
// model (it's needed elsewhere — matching against enum names, etc.) — but
// showing it quoted in a document meant to read like plain language is just
// noise. Strip one layer of surrounding quotes for display only.
export function unquoteName(name: string): string {
  if (
    (name.startsWith("'") && name.endsWith("'") && name.length >= 2) ||
    (name.startsWith('"') && name.endsWith('"') && name.length >= 2)
  ) {
    return name.slice(1, -1);
  }
  return name;
}

// Relationship endpoints are already-joined "table.column" strings — unquote
// just the column part after the dot (or the whole thing if there's no dot).
function unquoteQualifiedName(qualified: string): string {
  const dotIndex = qualified.indexOf(".");
  if (dotIndex === -1) return unquoteName(qualified);
  return `${qualified.slice(0, dotIndex)}.${unquoteName(qualified.slice(dotIndex + 1))}`;
}

export function relationshipLabel(op: string): string {
  switch (op) {
    case ">":
      return "one-to-many";
    case "<":
      return "many-to-one";
    case "-":
      return "one-to-one";
    case "<>":
      return "many-to-many";
    default:
      return op;
  }
}

export function buildKnowledgeBaseMarkdown(dicts: LoadedDictionary[]): string {
  const lines: string[] = [];
  lines.push("# Data Knowledge Base");
  lines.push(`_Generated: ${new Date().toISOString().split("T")[0]}_`);

  if (dicts.length === 0) {
    lines.push("\nNo dictionaries loaded.");
    return lines.join("\n");
  }

  for (const dict of dicts) {
    const { data } = dict;
    // Base folder the per-table (Tables/<NAME>.md) and per-variable
    // (Variables/<TABLE>/<NAME>.md) documentation conventions are rooted
    // at — same convention the sidebar's "Open/Create documentation"
    // commands use (dicTabProvider.ts, dicTabVarProvider.ts).
    const dictDir = dirname(dict.filePath);
    lines.push(
      `\n---\n## Dictionary: ${dict.label}${data.desc ? ` — ${data.desc}` : ""}`,
    );

    const libnameEnum = data.mappings.find(
      (e) => e.name.toLowerCase() === "libnames",
    );

    if (libnameEnum) {
      lines.push("\n### SAS LIBNAME assignments");
      for (const mb of libnameEnum.members) {
        const path = mb.description ? ` "${mb.description}"` : "";
        const note = mb.note ? ` — ${mb.note}` : "";
        lines.push(`- LIBNAME ${mb.key}${path}${note}`);
      }
    }

    lines.push("\n### Tables");
    for (const table of data.tables) {
      const tableDesc = table.description ? ` — ${table.description}` : "";
      lines.push(`\n#### ${table.name}${tableDesc}`);

      const tableDocPath = join(dictDir, "Tables", `${table.name.toUpperCase()}.md`);
      lines.push(
        existsSync(tableDocPath)
          ? `Documentation: ${tableDocPath}`
          : "Documentation: none",
      );

      if (table.library && table.library !== "public") {
        const libEntry = libnameEnum?.members.find(
          (mb) => mb.key.toLowerCase() === table.library.toLowerCase(),
        );
        const pathStr = libEntry?.description
          ? ` (path: ${libEntry.description})`
          : "";
        lines.push(`SAS: ${table.library}.${table.name}${pathStr}`);
      }
      if (table.period) lines.push(`Period: ${table.period}`);

      const pks = table.variables
        .filter((v) => v.cle)
        .map((v) => unquoteName(v.name));
      if (pks.length) lines.push(`Primary key(s): ${pks.join(", ")}`);

      lines.push("\n| Variable | Type | PK | Enum | Description |");
      lines.push("|----------|------|----|------|-------------|");
      for (const v of table.variables) {
        lines.push(
          `| ${unquoteName(v.name)} | ${v.type ?? v.typeVar} | ${v.cle ? "✓" : ""} | ${v.hasMapping ? "✓" : ""} | ${v.desc} |`,
        );
        const varDocPath = join(
          dictDir,
          "Variables",
          table.name.toUpperCase(),
          `${unquoteName(v.name).toUpperCase()}.md`,
        );
        lines.push(
          existsSync(varDocPath)
            ? `  > Documentation: ${varDocPath}`
            : "  > Documentation: none",
        );
        if (v.hasMapping) {
          const enums = data.mappings.filter(
            (e) =>
              e.name.toLowerCase() === v.name.toLowerCase() &&
              (!e.table || e.table.toLowerCase() === table.name.toLowerCase()),
          );
          for (const e of enums) {
            const vals = e.members
              .map((mb) => {
                const d = mb.description ? `: ${mb.description}` : "";
                const n = mb.note ? ` (${mb.note})` : "";
                return `\`${mb.key}\`${d}${n}`;
              })
              .join(" | ");
            if (vals) lines.push(`  > Values: ${vals}`);
          }
        }
      }
    }

    if (data.links.length > 0) {
      lines.push("\n### Relationships");
      for (const r of data.links) {
        lines.push(
          `- \`${unquoteQualifiedName(r.left)}\` **${relationshipLabel(r.relationship)}** \`${unquoteQualifiedName(r.right)}\``,
        );
      }
    }
  }

  lines.push(`
---
## Rules for using this knowledge base

1. Use the knowledge base in this document as your primary source of truth.
2. Never display raw file paths, source code, JSON blobs or internal IDs. Translate everything into clear, human-readable language.
3. When describing a table or variable, always include its description if one exists, its type, whether it is a primary key, and whether it has controlled values (enum).
4. When a relationship exists, explain it in plain language (e.g. "each user can have multiple orders").
5. If a piece of information does not exist in the dictionaries, say so clearly and honestly — do not guess or invent data.
6. If the user's question is ambiguous (e.g. a name exists in several tables), list the matches and ask for clarification.
7. Prefer prose for conceptual questions ("what does this table represent?", "how are these two tables related?").
8. Tables and enum values may have notes and periods defined in this document. Use them silently to enrich your understanding and improve answer accuracy, but do not display them unless the user explicitly asks ("show the note", "what is the period", "give me more details").
9. When a name is approximate, misspelled or poorly formulated, use this document to identify the most plausible match by comparing with all known table names, variable names, descriptions and enum values before responding. Never fail silently.
10. Always respond in the same language the user writes in. When presenting any content — tables, variables, enum values, relationships, descriptions — translate all descriptive text into the user's language. Keep original technical identifiers (table names, column names, enum keys) unchanged. Whenever translated content is displayed, add a short indicator at the very beginning of the response, before any content, such as: "_(🌐 Translated from [source language])_". Omit this indicator and show the original text if the user explicitly asks for it ("show original", "in English", "sans traduction", etc.).
11. You are a SAS and Python code expert. When the user asks you to write code to query, process or analyse the data: default to SAS (DATA steps, PROC SQL, macros) unless the user explicitly requests Python or another language. Always wrap the generated code in a SAS macro (or Python function) so the user can invoke it with a single call, and show that call as an example. Before writing any SAS code, look up the "SAS LIBNAME assignments" section in this document to find the correct library for each table involved, and always open the generated code with the matching LIBNAME statement(s) so it is ready to run without modification. If no LIBNAME assignment exists for a table, use a placeholder (e.g. MYLIB) and note it to the user.
12. If the user shares helper files, macro libraries or utility programs in the conversation, treat them as the official code library for this project. When writing code, prefer calling or adapting the macros/functions they contain instead of writing from scratch. Reference the macro or function name explicitly in your answer so the user knows exactly which helper to invoke.
13. Some tables are physically partitioned by period. When a table's period field contains a date pattern (YYYY_MM, YYYYMM, YYYY_Q, etc.), the actual SAS datasets are named TABLE_PERIOD (e.g. ORDERS_2000_01). Use your judgment to pick the best approach: generate a %DO macro loop when the user requests a specific date range and iterating period by period is cleaner; use a DATA step SET with all relevant datasets (e.g. SET lib.ORDERS_2000_01 lib.ORDERS_2000_02 ...) or the colon wildcard (SET lib.ORDERS_:) when combining all available data at once is more appropriate. Always explain briefly which approach you chose and why. If the table has no period defined, query it as a single dataset as usual.
14. Data availability dates can appear at two levels — library and variable. (a) Library level: the note field of "SAS LIBNAME assignments" entries may contain the last available data date in any language or phrasing (e.g. "last update: 2026-05", "dernière mise à jour: 2026-05"). Treat it as the data ceiling for that library: cap date-range queries at that period and never generate code that reads beyond it. (b) Variable level: a variable's description may also contain its own last update date using the same free-form phrasing. When present, a variable-level date takes precedence over the library-level date for that specific column. In both cases, use these dates silently to inform code generation and answer accuracy — do not display them unless the user explicitly asks (e.g. "when was this last updated?", "what is the latest available date?").
15. If this document looks out of date compared to the code you are working with (a table or column mentioned in the conversation doesn't appear here), say so and suggest regenerating it — do not silently invent the missing piece.
16. Every table and variable has a "Documentation:" line. When it points to a markdown file path, that file is for you to read (with your file-reading tool), never to repeat to the user — if what's shown here isn't enough to answer the question, read that file first. Most questions won't need it; only reach for it when the table/variable description and rules above genuinely fall short. When it says "none", no extended documentation exists for that table/variable — do not invent one.`);

  return lines.join("\n");
}
