#!/usr/bin/env node
import { existsSync } from "fs";
import { dirname, join } from "path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { loadDictionaries, type LoadedDictionary } from "./dictionary.js";
import { buildKnowledgeBaseMarkdown, relationshipLabel, unquoteName } from "./context.js";
import { fuzzySuggest, phoneticSuggest } from "./fuzzySearch.js";
import type { OutputTable, OutputVariable, EnumNodeElt, MemberNode } from "./parser/ast_to_data.js";

// Same Tables/<NAME>.md and Variables/<TABLE>/<NAME>.md convention used by
// buildKnowledgeBaseMarkdown (context.ts) and the sidebar's "Open/Create
// documentation" commands (dicTabProvider.ts, dicTabVarProvider.ts).
function tableDocPath(dict: LoadedDictionary, tableName: string): string {
  return join(dirname(dict.filePath), "Tables", `${tableName.toUpperCase()}.md`);
}
function variableDocPath(
  dict: LoadedDictionary,
  tableName: string,
  variableName: string,
): string {
  return join(
    dirname(dict.filePath),
    "Variables",
    tableName.toUpperCase(),
    `${unquoteName(variableName).toUpperCase()}.md`,
  );
}

// ── CLI args ──────────────────────────────────────────────────────────────────
// Usage: node dist/index.js --path /dir1 --path /file.rd
function parsePaths(): string[] {
  const args = process.argv.slice(2);
  const paths: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === "--path" || args[i] === "-p") && args[i + 1]) {
      paths.push(args[++i]);
    }
  }
  if (process.env.F4DATA_PATH) {
    paths.push(...process.env.F4DATA_PATH.split(",").map((s) => s.trim()));
  }
  return paths;
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function findDictionary(
  dicts: LoadedDictionary[],
  name?: string,
): LoadedDictionary | undefined {
  if (!name) return dicts[0];
  return dicts.find(
    (d) =>
      d.label.toLowerCase() === name.toLowerCase() || d.filePath.endsWith(name),
  );
}

// ── Tool definitions ──────────────────────────────────────────────────────────
const TOOLS: Tool[] = [
  {
    name: "list_tables",
    description:
      "List all tables in a dictionary with their description and variable count.",
    inputSchema: {
      type: "object",
      properties: {
        dictionary: {
          type: "string",
          description:
            "Dictionary name (optional — defaults to the first loaded dictionary).",
        },
      },
    },
  },
  {
    name: "get_table_schema",
    description:
      "Return the full schema of a table: columns, types, primary keys, settings, enum flags, and the path to its extended documentation file (and each variable's), when one exists.",
    inputSchema: {
      type: "object",
      required: ["table"],
      properties: {
        table: { type: "string", description: "Table name." },
        dictionary: {
          type: "string",
          description: "Dictionary name (optional).",
        },
      },
    },
  },
  {
    name: "search_variables",
    description:
      "Search for variables (columns) by name or type across all tables of a dictionary. Each match includes the path to its extended documentation file, when one exists.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: {
          type: "string",
          description: "Keyword to search in variable names or types.",
        },
        dictionary: {
          type: "string",
          description: "Dictionary name (optional).",
        },
      },
    },
  },
  {
    name: "get_relationships",
    description:
      "Return all relationships (REF) defined in a dictionary, optionally filtered by table.",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Filter relationships involving this table (optional).",
        },
        dictionary: {
          type: "string",
          description: "Dictionary name (optional).",
        },
      },
    },
  },
  {
    name: "get_enum_values",
    description:
      "Return the allowed enum values for a variable, with their descriptions.",
    inputSchema: {
      type: "object",
      required: ["variable"],
      properties: {
        variable: { type: "string", description: "Variable (column) name." },
        table: {
          type: "string",
          description: "Table name to narrow the search (optional).",
        },
        dictionary: {
          type: "string",
          description: "Dictionary name (optional).",
        },
      },
    },
  },
  {
    name: "search_enum_values",
    description:
      "Search across all enums for a keyword in value keys or their descriptions. Useful to find which variable uses a specific coded value.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: {
          type: "string",
          description: "Keyword to search in enum keys or descriptions.",
        },
        dictionary: {
          type: "string",
          description: "Dictionary name (optional).",
        },
      },
    },
  },
  {
    name: "describe_database",
    description:
      "Return a high-level narrative description of the database: its purpose, tables, relationships and key variables.",
    inputSchema: {
      type: "object",
      properties: {
        dictionary: {
          type: "string",
          description: "Dictionary name (optional).",
        },
      },
    },
  },
  {
    name: "list_dictionaries",
    description:
      "List all loaded dictionaries with their file path and table count.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "reload_dictionaries",
    description:
      "Reload all .rd files from disk and return the updated knowledge base. Call this after the user says they have updated or added a dictionary.",
    inputSchema: { type: "object", properties: {} },
  },
];

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  const paths = parsePaths();
  let dicts = await loadDictionaries(paths);
  process.stderr.write(
    dicts.length === 0
      ? "f4data-mcp: started with no dictionaries loaded.\n"
      : `f4data-mcp: loaded ${dicts.length} dictionar${dicts.length === 1 ? "y" : "ies"}: ${dicts.map((d) => d.label).join(", ")}\n`,
  );

  const instructions = buildKnowledgeBaseMarkdown(dicts);

  const server = new Server(
    { name: "f4data", version: "1.0.0" },
    { capabilities: { tools: {}, resources: {}, prompts: {} }, instructions },
  );

  // ── Resources: one per .rd file ─────────────────────────────────────────────
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: dicts.map((d) => ({
      uri: `f4data://dictionary/${encodeURIComponent(d.label)}`,
      name: d.label,
      description: d.data.desc || `Dictionary: ${d.label}`,
      mimeType: "application/json",
    })),
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
    const label = decodeURIComponent(
      req.params.uri.replace("f4data://dictionary/", ""),
    );
    const dict = dicts.find((d) => d.label === label);
    if (!dict) {
      throw new Error(`Dictionary '${label}' not found.`);
    }
    return {
      contents: [
        {
          uri: req.params.uri,
          mimeType: "application/json",
          text: JSON.stringify(dict.data, null, 2),
        },
      ],
    };
  });

  // ── Prompts ─────────────────────────────────────────────────────────────────
  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: [
      {
        name: "data_analyst",
        description:
          "Start a data analysis session on the loaded dictionaries.",
        arguments: [
          {
            name: "question",
            description: "Your question about the data.",
            required: false,
          },
        ],
      },
    ],
  }));

  server.setRequestHandler(GetPromptRequestSchema, async (req) => {
    if (req.params.name !== "data_analyst")
      throw new Error(`Unknown prompt: ${req.params.name}`);
    const question = req.params.arguments?.question as string | undefined;
    const overview = dicts
      .map(
        (d) =>
          `- **${d.label}**: ${d.data.tables.map((t) => t.name).join(", ")}`,
      )
      .join("\n");

    const userMessage = question
      ? question
      : "Give me an overview of the available data.";

    return {
      description: "Data analysis session on f4data dictionaries",
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `You are a data owner and expert analyst. Here are the available dictionaries:\n${overview}\n\n${userMessage}`,
          },
        },
      ],
    };
  });

  // ── Tools ───────────────────────────────────────────────────────────────────
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS,
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name, arguments: args } = req.params;
    const a = (args ?? {}) as Record<string, string>;

    switch (name) {
      // ── list_dictionaries ──────────────────────────────────────────────────
      case "list_dictionaries": {
        const rows = dicts.map(
          (d) =>
            `• **${d.label}** — ${d.data.tables.length} table(s), ${d.data.links.length} relation(s)\n  File: ${d.filePath}`,
        );
        return { content: [{ type: "text", text: rows.join("\n") }] };
      }

      // ── list_tables ────────────────────────────────────────────────────────
      case "list_tables": {
        const dict = findDictionary(dicts, a.dictionary);
        if (!dict)
          return {
            content: [
              { type: "text", text: `Dictionary '${a.dictionary}' not found.` },
            ],
          };

        const lines = dict.data.tables.map((t) => {
          const pkVars = t.variables.filter((v) => v.cle).map((v) => v.name);
          const desc = t.description ? ` — ${t.description}` : "";
          const pk = pkVars.length ? ` [PK: ${pkVars.join(", ")}]` : "";
          return `• **${t.name}**${desc}${pk} (${t.variables.length} variable${t.variables.length === 1 ? "" : "s"})`;
        });

        const header = `# Dictionary: ${dict.label}${dict.data.desc ? `\n${dict.data.desc}` : ""}\n\n`;
        return { content: [{ type: "text", text: header + lines.join("\n") }] };
      }

      // ── get_table_schema ───────────────────────────────────────────────────
      case "get_table_schema": {
        const dict = findDictionary(dicts, a.dictionary);
        if (!dict)
          return {
            content: [
              { type: "text", text: `Dictionary '${a.dictionary}' not found.` },
            ],
          };

        const q = a.table?.toLowerCase() ?? "";
        let table = dict.data.tables.find(
          (t) => t.name.toLowerCase() === q,
        );
        if (!table) {
          const partialMatches = dict.data.tables.filter((t) =>
            t.name.toLowerCase().includes(q)
          );
          if (partialMatches.length === 1) {
            table = partialMatches[0];
          } else if (partialMatches.length > 1) {
            const names = partialMatches.map((t) => `**${t.name}**`).join(", ");
            return {
              content: [{ type: "text", text: `'${a.table}' matches several tables in '${dict.label}': ${names}. Please be more specific.` }],
            };
          }
        }
        if (!table) {
          const names = dict.data.tables.map((t) => t.name).join(", ");
          return {
            content: [
              {
                type: "text",
                text: `Table '${a.table}' not found in '${dict.label}'. Available: ${names}`,
              },
            ],
          };
        }

        const lines: string[] = [`# Table: ${table.name}`];
        if (table.description) lines.push(`> ${table.description}`);
        const tableDoc = tableDocPath(dict, table.name);
        lines.push(
          existsSync(tableDoc) ? `Documentation: ${tableDoc}` : "Documentation: none",
        );
        lines.push("");
        lines.push("| Variable | Type | PK | Settings | Enum | Doc | Description |");
        lines.push("|----------|------|----|----------|------|-----|-------------|");
        const variableDocs: { name: string; path: string }[] = [];
        for (const v of table.variables) {
          const pk = v.cle ? "✓" : "";
          const settings = v.settings.filter((s) => s !== "pk").join(", ");
          const hasEnum = v.hasMapping ? "✓" : "";
          const varDoc = variableDocPath(dict, table.name, v.name);
          const hasDoc = existsSync(varDoc);
          if (hasDoc) variableDocs.push({ name: unquoteName(v.name), path: varDoc });
          lines.push(
            `| ${v.name} | ${v.type ?? ""} | ${pk} | ${settings} | ${hasEnum} | ${hasDoc ? "✓" : ""} | ${v.desc} |`,
          );
        }
        if (variableDocs.length > 0) {
          lines.push("\n## Variable documentation");
          for (const { name, path } of variableDocs) {
            lines.push(`- ${name}: ${path}`);
          }
        }

        // Relationships involving this table
        const rels = dict.data.links.filter(
          (r) =>
            r.left.split(".")[0].toLowerCase() === table.name.toLowerCase() ||
            r.right.split(".")[0].toLowerCase() === table.name.toLowerCase(),
        );
        if (rels.length > 0) {
          lines.push("\n## Relationships");
          for (const r of rels) {
            lines.push(
              `• \`${r.left}\` **${relationshipLabel(r.relationship)}** \`${r.right}\``,
            );
          }
        }

        return { content: [{ type: "text", text: lines.join("\n") }] };
      }

      // ── search_variables ───────────────────────────────────────────────────
      case "search_variables": {
        const dict = findDictionary(dicts, a.dictionary);
        if (!dict)
          return {
            content: [
              { type: "text", text: `Dictionary '${a.dictionary}' not found.` },
            ],
          };

        const q = a.query?.toLowerCase() ?? "";
        const matches: string[] = [];
        const candidates: { table: OutputTable; variable: OutputVariable }[] = [];

        for (const t of dict.data.tables) {
          for (const v of t.variables) {
            candidates.push({ table: t, variable: v });
            if (
              v.name.toLowerCase().includes(q) ||
              (v.type ?? "").toLowerCase().includes(q) ||
              v.desc.toLowerCase().includes(q)
            ) {
              const pk = v.cle ? " [PK]" : "";
              const enum_ = v.hasMapping ? " [has enum]" : "";
              const varDoc = variableDocPath(dict, t.name, v.name);
              const doc = existsSync(varDoc) ? ` [doc: ${varDoc}]` : "";
              matches.push(
                `• **${t.name}.${v.name}** : ${v.type ?? "?"}${pk}${enum_}${doc}${v.desc ? ` — ${v.desc}` : ""}`,
              );
            }
          }
        }

        if (matches.length === 0) {
          let suggestions = fuzzySuggest(a.query ?? "", candidates, [
            "variable.name",
            "variable.desc",
          ]);
          if (suggestions.length === 0) {
            suggestions = phoneticSuggest(
              a.query ?? "",
              candidates,
              (c) => c.variable.name,
            );
          }
          if (suggestions.length > 0) {
            const lines = suggestions.map(
              (s) =>
                `• **${s.table.name}.${s.variable.name}**${s.variable.desc ? ` — ${s.variable.desc}` : ""}`,
            );
            return {
              content: [
                {
                  type: "text",
                  text:
                    `No exact match for '${a.query}' in '${dict.label}'. Did you mean:\n\n` +
                    lines.join("\n"),
                },
              ],
            };
          }
          return {
            content: [
              {
                type: "text",
                text: `No variable matching '${a.query}' found in '${dict.label}'.`,
              },
            ],
          };
        }
        return {
          content: [
            {
              type: "text",
              text:
                `# Variables matching "${a.query}" in ${dict.label}\n\n` +
                matches.join("\n"),
            },
          ],
        };
      }

      // ── get_relationships ──────────────────────────────────────────────────
      case "get_relationships": {
        const dict = findDictionary(dicts, a.dictionary);
        if (!dict)
          return {
            content: [
              { type: "text", text: `Dictionary '${a.dictionary}' not found.` },
            ],
          };

        let links = dict.data.links;
        if (a.table) {
          const t = a.table.toLowerCase();
          links = links.filter(
            (r) =>
              r.left.split(".")[0].toLowerCase() === t ||
              r.right.split(".")[0].toLowerCase() === t,
          );
        }

        if (links.length === 0) {
          const msg = a.table
            ? `No relationships found for table '${a.table}' in '${dict.label}'.`
            : `No relationships defined in '${dict.label}'.`;
          return { content: [{ type: "text", text: msg }] };
        }

        const lines = links.map(
          (r) =>
            `• \`${r.left}\` **${relationshipLabel(r.relationship)}** \`${r.right}\``,
        );
        const header = a.table
          ? `# Relationships for table '${a.table}' in ${dict.label}`
          : `# All relationships in ${dict.label}`;
        return {
          content: [{ type: "text", text: header + "\n\n" + lines.join("\n") }],
        };
      }

      // ── get_enum_values ────────────────────────────────────────────────────
      case "get_enum_values": {
        const dict = findDictionary(dicts, a.dictionary);
        if (!dict)
          return {
            content: [
              { type: "text", text: `Dictionary '${a.dictionary}' not found.` },
            ],
          };

        const varName = a.variable?.toLowerCase() ?? "";
        const tableName = a.table?.toLowerCase();

        const matches = dict.data.mappings.filter((m) => {
          const nameMatch = m.name.toLowerCase() === varName;
          if (!nameMatch) return false;
          if (tableName) return (m.table ?? "").toLowerCase() === tableName;
          return true;
        });

        if (matches.length === 0) {
          return {
            content: [
              {
                type: "text",
                text: `No enum found for variable '${a.variable}'${a.table ? ` in table '${a.table}'` : ""} in '${dict.label}'.`,
              },
            ],
          };
        }

        const lines: string[] = [];
        for (const m of matches) {
          lines.push(`## ${m.table ? `${m.table}.` : ""}${m.name}`);
          lines.push("| Value | Description |");
          lines.push("|-------|-------------|");
          for (const member of m.members) {
            lines.push(
              `| \`${member.key}\` | ${member.description} |`,
            );
          }
          lines.push("");
        }

        return {
          content: [
            {
              type: "text",
              text: `# Enum values for '${a.variable}'\n\n` + lines.join("\n"),
            },
          ],
        };
      }

      // ── search_enum_values ────────────────────────────────────────────────
      case "search_enum_values": {
        const dict = findDictionary(dicts, a.dictionary);
        if (!dict)
          return {
            content: [
              { type: "text", text: `Dictionary '${a.dictionary}' not found.` },
            ],
          };

        const q = a.query?.toLowerCase() ?? "";
        const matches: string[] = [];
        const candidates: { mapping: EnumNodeElt; member: MemberNode }[] = [];

        for (const m of dict.data.mappings) {
          for (const mb of m.members) {
            candidates.push({ mapping: m, member: mb });
          }
          const hitMembers = m.members.filter(
            (mb) =>
              mb.key.toLowerCase().includes(q) ||
              mb.description.toLowerCase().includes(q) ||
              mb.note.toLowerCase().includes(q),
          );
          if (hitMembers.length > 0) {
            const prefix =
              m.table && m.table !== "Global" ? `${m.table}.${m.name}` : m.name;
            for (const mb of hitMembers) {
              const note = mb.note ? ` *(${mb.note})*` : "";
              matches.push(
                `• **${prefix}** → \`${mb.key}\` : ${mb.description}${note}`,
              );
            }
          }
        }

        if (matches.length === 0) {
          let suggestions = fuzzySuggest(a.query ?? "", candidates, [
            "member.key",
            "member.description",
          ]);
          if (suggestions.length === 0) {
            suggestions = phoneticSuggest(
              a.query ?? "",
              candidates,
              (c) => c.member.key,
            );
          }
          if (suggestions.length > 0) {
            const lines = suggestions.map((s) => {
              const prefix =
                s.mapping.table && s.mapping.table !== "Global"
                  ? `${s.mapping.table}.${s.mapping.name}`
                  : s.mapping.name;
              return `• **${prefix}** → \`${s.member.key}\` : ${s.member.description}`;
            });
            return {
              content: [
                {
                  type: "text",
                  text:
                    `No exact match for '${a.query}' in '${dict.label}'. Did you mean:\n\n` +
                    lines.join("\n"),
                },
              ],
            };
          }
          return {
            content: [
              {
                type: "text",
                text: `No enum value matching '${a.query}' found in '${dict.label}'.`,
              },
            ],
          };
        }
        return {
          content: [
            {
              type: "text",
              text:
                `# Enum values matching "${a.query}" in ${dict.label}\n\n` +
                matches.join("\n"),
            },
          ],
        };
      }

      // ── describe_database ──────────────────────────────────────────────────
      case "describe_database": {
        const dict = findDictionary(dicts, a.dictionary);
        if (!dict)
          return {
            content: [
              { type: "text", text: `Dictionary '${a.dictionary}' not found.` },
            ],
          };

        const { data } = dict;
        const lines: string[] = [];

        lines.push(`# Database: ${dict.label}`);
        if (data.desc) lines.push(`\n${data.desc}`);

        lines.push(`\n## Overview`);
        lines.push(`- **${data.tables.length}** table(s)`);
        lines.push(`- **${data.links.length}** relationship(s)`);
        lines.push(`- **${data.mappings.length}** enum(s)`);

        lines.push(`\n## Tables`);
        for (const t of data.tables) {
          const pkVars = t.variables.filter((v) => v.cle).map((v) => v.name);
          lines.push(`\n### ${t.name}`);
          if (t.description) lines.push(`${t.description}`);
          lines.push(
            `${t.variables.length} variable(s)${pkVars.length ? `, primary key(s): ${pkVars.join(", ")}` : ""}`,
          );

          const enumVars = t.variables
            .filter((v) => v.hasMapping)
            .map((v) => v.name);
          if (enumVars.length)
            lines.push(
              `Variables with controlled values: ${enumVars.join(", ")}`,
            );
        }

        if (data.links.length > 0) {
          lines.push(`\n## Relationships`);
          for (const r of data.links) {
            lines.push(
              `- \`${r.left}\` **${relationshipLabel(r.relationship)}** \`${r.right}\``,
            );
          }
        }

        return { content: [{ type: "text", text: lines.join("\n") }] };
      }

      // ── reload_dictionaries ────────────────────────────────────────────────
      case "reload_dictionaries": {
        dicts = await loadDictionaries(paths);
        if (dicts.length === 0) {
          return { content: [{ type: "text", text: "Reload complete — no dictionary found. Please add .rd files via the f4data extension." }] };
        }
        const kb = buildKnowledgeBaseMarkdown(dicts);
        return {
          content: [{
            type: "text",
            text: `Reload complete — ${dicts.length} dictionar${dicts.length === 1 ? "y" : "ies"} loaded.\n\nUpdated knowledge base:\n\n${kb}`,
          }],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`f4data-mcp fatal error: ${err}\n`);
  process.exit(1);
});
