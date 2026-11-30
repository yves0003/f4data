![f4data](https://img.shields.io/badge/f4data-0.8.7-blue)

# f4data — Data Dictionary for VS Code

> 📊 **f4data** brings your data dictionary into VS Code. Instantly explore dictionaries, tables, variable definitions, and documentation — right in your editor. Ideal for credit analysts, quants, and model risk teams focused on model governance and data onboarding.

![f4data demo](https://res.cloudinary.com/lokalistic/image/upload/v1769034556/vscode_ext/f4data-example_t00er3.gif)

## Table of Contents

- [Features](#features)
- [Installation](#installation)
- [Getting Started](#getting-started)
- [File Format (.rd)](#file-format-rd)
- [Supported File Types](#supported-file-types)
- [Configuration](#configuration)
- [Commands](#commands)
- [AI Integration](#ai-integration)
- [Troubleshooting](#troubleshooting)
- [Roadmap](#roadmap)
- [License](#license)

---

## Features

f4data enables seamless data dictionary management within VS Code:

- 📚 **Navigate Dictionaries** — List and explore multiple dictionaries with ease
- 📊 **Visualize Tables** — Interactive canvas view with zoom, pan, and intelligent layout
- 🔍 **Explore Variables** — Browse all columns, types, constraints, and mappings per table
- 📖 **Rich Markdown Documentation** — Attach documentation to dictionaries, tables and variables, rendered with math (KaTeX), adaptive syntax highlighting, task lists, footnotes, emoji, images, copy-to-clipboard code blocks, and cross-links to other tables/variables/mappings (`[[...]]`)
- 🔗 **Define Relationships** — Create foreign keys and multi-table relationships with visual links
- 📥 **Export to Excel** — Generate formatted data sheets from your schema definitions
- 🤖 **AI-Ready Context** — Generate a knowledge base (`knowledge_base.md`) from your dictionaries, or expose them live to any MCP-compatible AI client via the bundled MCP server
- ⚙️ **Manage Workspace** — Set working directories and persist configuration per dictionary
- 🔄 **Real-time Updates** — Reload dictionaries on file changes (with refresh command)
- 🌍 **Localized** — Available in English, French and European Portuguese

---

## Installation

### Via VS Code Marketplace (Recommended)

1. Open **VS Code**
2. Go to **Extensions** (Ctrl+Shift+X / Cmd+Shift+X)
3. Search for **f4data**
4. Click **Install**
5. Reload VS Code if prompted

### Direct Link
[Install f4data from VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=yves0003.f4data)

---

## Getting Started

### Step 1: Create a Dictionary Folder

Create a new folder for each data dictionary you want to manage:

```
my_database/
├── Documents/        # General documentation (optional)
├── Tables/           # Table-specific docs (optional)
├── Variables/        # Variable-specific docs (optional)
└── schema.rd         # Table & relationship definitions (required)
```

### Step 2: Define Your Schema

Create a `.rd` file (e.g., `schema.rd`) and define your tables:

```
# Table for all the users
TABLE users {
  id integer [PK]
  username varchar
  email varchar 
  created_at date
  role varchar
}

TABLE orders {
  id integer [PK]
  user_id integer
  total float
  status varchar
  created_at date
}

TABLE order_items {
  id integer [PK]
  order_id integer
  product_id integer
  quantity integer
  price float
}

enum user_role {
  admin: Administrator
  editor: Can modify
  viewer: Read-only
}

enum order.status {
  pending: Awaiting payment [note: "Waiting to be processed's"]
  paid: Payment confirmed
  shipped: In transit
  delivered: Delivered
  cancelled: Cancelled
}

ref: orders.user_id > users.id
ref: order_items.order_id - orders.id

```

### Step 3: Add Documentation (Optional)

Create markdown files to enhance your data dictionary:

- **`Documents/` folder** — Store general documentation (Change logs, modus operandi, etc.)
- **`Tables/` folder** — Store table-specific documentation (naming conventions, business logic, examples). One file per table, named after the table (e.g. `USERS.md`).
- **`Variables/` folder** — Store variable-specific documentation, one subfolder per table (e.g. `Variables/USERS/EMAIL.md`), for columns that need more context than a short description.

Right-click a variable in the **Variables** view and choose **Create variable documentation** to scaffold the file (and its folder) automatically. A variable with documentation shows its icon tinted green in the sidebar.

#### Markdown rendering

Documentation is rendered in a dedicated preview panel (not VS Code's built-in markdown preview), with support for:

- **Math** — LaTeX via KaTeX (`$inline$` and `$$block$$`)
- **Syntax highlighting** — adaptive to your current light/dark/high-contrast theme, SAS included
- **Task lists** (`- [x] done`), **footnotes** (`[^1]`), **heading anchors**, **emoji shortcodes** (`:tada:`)
- **Images** — local files, `https://` URLs, and `data:` URIs
- **Copy-to-clipboard button** on every code block
- **Cross-links** to another table, variable or mapping with `[[DictionaryName.TableName]]`, `[[TableName.VariableName]]` or `[[MappingName]]`
- **Links to any file or folder** — `[Open folder](../relative/path)` opens it in your OS file explorer; a link to another `.md` file opens it in the same documentation panel; a link to any other file (e.g. `.pdf`, `.xlsx`, `.docx`) opens it with your system's default application
- **`command:` links** to run `f4data.*` commands or a safe subset of built-in VS Code commands (`workbench.*`, `editor.*`, `vscode.*`, `view.*` with no arguments)

Documents opened from different places (sidebar, a table, a variable) that resolve to the same file share a single tab instead of opening duplicates.

Example structure:
```
my_database/
├── Documents/
│   ├── Change_Log.md
│   ├── Architecture.md
├── Tables/
│   ├── USERS.md
│   ├── ORDERS.md
├── Variables/
│   ├── USERS/
│   │   └── EMAIL.md
└── schema.rd
```

### Step 4: View in VS Code

1. Open your workspace containing the dictionary folder
2. Look for **f4data** in the **Explorer** sidebar (or use View > Open View)
3. Click on your dictionary to expand it
4. Explore tables, variables, and documentation

---

## File Format (.rd)

The `.rd` (Reference Data) file is a custom format for defining your data schema.

### Syntax Overview

#### Tables
```
TABLE table_name {
  column_name: type [CONSTRAINTS]
  another_column: type
}
```

**Supported Types:**
- `integer`, `float`, `boolean`
- `varchar`, `text`, `string`
- `timestamp`, `date`
- (Custom types supported)

**Constraints:**
- `PK` — Primary Key


#### Mappings (Enums)
```
enum mapping_name {
  key1: "Description 1"
  key2: "Description 2"
  key3: "Description 3"
}
```

#### Relationships
```
ref: table1.column - table2.column
```

### Special Rules

- **Hidden Tables:** add an underscore to the end of a table name to exclude it from diagrams
  ```
  TABLE internal_cache_ { ... }
  ```
- **Comments:** Use `//` for single-line comments
  ```
  TABLE users {
    id: integer [PK]  // Unique identifier
  }
  ```

---

## Supported File Types

| Format | Purpose | Status |
|--------|---------|--------|
| `.rd` | Schema definitions (tables, variables, mappings, relationships) | ✅ Fully supported |
| `.md` | Documentation (markdown) for tables and dictionaries, rendered in a dedicated panel | ✅ Fully supported |
| `.pdf`, `.xlsx`, `.docx`, … | Linked from documentation | ✅ Opened with your system's default application |

---

## Configuration

### Settings

Access settings via **Preferences > Settings > f4data** (or the ⚙️ gear button in the Dictionaries view title bar):

- `f4data.excel.tableHeaderExcelColor.default` — Header color for default tables
- `f4data.excel.tableHeaderExcelColor.tables` — Header color for table sheets
- `f4data.excel.tableHeaderExcelColor.mapping` — Header color for mapping sheets
  - The three color settings accept a hex string; open your `settings.json` as JSON to get a color swatch/picker on them.
- `f4data.variables.canCreateDoc` — Show the option to create documentation for a variable
- `f4data.snippets` — Maps a language id to the path of its SAS-style snippets JSON file, e.g. `{ "sas": "/path/to/sas.json", "python": "/path/to/python.json" }`. Overrides the automatic detection (any `.json` file containing the language name, found when adding a dictionary) for that language. Reload the window after changing it.

### Working Directory

For each dictionary, you can set a **working directory** via:
1. Right-click dictionary in explorer
2. Select **Update Working Directory**
3. Enter the path to your data files

---

## Commands

| Command | Description |
|---------|-------------|
| `f4data.refreshAll` | Reload all dictionaries |
| `f4data.addDictionaries` | Add a new dictionary |
| `f4data.exportToExcel` | Export the selected dictionary's schema to Excel |
| `f4data.exportAllToExcel` | Export every dictionary's schema to Excel |
| `f4data.generateContext` | Generate a `knowledge_base.md` summarizing all your dictionaries, for use with an AI assistant |
| `f4data.searchWebview` | Search across a dictionary's tables and variables |
| `f4data.mapWebview` | Open the interactive table/relationship diagram |
| `f4data.openFolder` | Open a folder in your OS file explorer, a `.md` file in the documentation panel, or any other file with its default application |
| `f4data.openSettings` | Open f4data's settings |
| `f4data.clickOnDicItem` | Navigate to dictionary item |
| `f4data.createVarDoc` | Scaffold a documentation file for a variable |

---

## AI Integration

f4data can feed your data dictionaries to an AI assistant in two complementary ways:

- **Knowledge base file** — run **f4data: Generate Context** to write a `knowledge_base.md` describing every dictionary (tables, variables, descriptions, enum values, relationships, and links to any extended documentation). Attach it to a chat, or use it as a project rules/Skill/`AGENTS.md` file for any AI coding tool that doesn't support MCP.
- **MCP server** (`packages/mcp-server`) — a [Model Context Protocol](https://modelcontextprotocol.io) server that exposes the same dictionaries live to any MCP-compatible client (Claude Desktop, Claude Code, etc.), through tools such as `list_tables`, `get_table_schema`, `search_variables`, `get_relationships`, `get_enum_values`, `search_enum_values` and `describe_database` — plus `reload_dictionaries` to pick up changes without restarting. It also ships a CLI to generate the same `knowledge_base.md` outside of VS Code.

---

## Troubleshooting

### Dictionary Not Appearing

**Problem:** Your dictionary folder doesn't appear in the f4data sidebar.

**Solutions:**
- Ensure your folder contains a `.rd` file
- Check that the folder structure matches the expected format
- Run **f4data: Refresh all** command (Cmd+Shift+P / Ctrl+Shift+P)
- Reload VS Code (Cmd+R / Ctrl+R)

### Syntax Highlighting Not Working

**Problem:** `.rd` files don't have syntax highlighting.

**Solution:**
- Ensure the extension is installed correctly
- Manually set file language: Click language indicator (bottom-right) → Select "f4data"

### Mappings Not Linking

**Problem:** Variables with `[ref: ...]` don't show the mapping.

**Solution:**
- Ensure the mapping name matches exactly (case-sensitive)
- Verify the mapping is defined in the same `.rd` file

### Performance Issues with Large Dictionaries

**Problem:** Canvas is slow or unresponsive with 50+ tables.

**Solutions:**
- Hide large tables using underscore suffix (`table_name_`)
- Use the table search feature to filter visible tables
- Ensure your system has adequate memory

---

### Report Issues

Found a bug or have a feature request? [Open an issue on GitHub](https://github.com/yves0003/f4data/issues)

---

## Roadmap

- [x] View dictionaries and tables
- [x] Visualize table relationships
- [x] Export to Excel
- [x] Multi-language support (English, French, European Portuguese)
- [x] AI integration (knowledge base generation, MCP server)
- [ ] Advanced search filters

---

## License

This project is licensed under the **Non-Commercial Use License** — see the [LICENSE](LICENSE) file for details.

---

## About

**f4data** is built by [Yves](https://yveszendja.com) for teams that need clarity in their data landscape. Perfect for credit risk analysts, quants, and model governance teams.

**Keywords:** Data Dictionary, VS Code Extension, Data Governance, BCBS 239, SR 11-7, Credit Risk, Quant Finance, SAS

---

## Support

- 🐛 [Issue Tracker](https://github.com/yves0003/f4data/issues)
- 💬 Discussions (coming soon)

---

**Happy data exploring!** 🚀
