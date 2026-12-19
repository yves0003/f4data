import * as fs from "fs";
import { TreeDataProvider, TreeView, window, workspace } from "vscode";
import path from "path";
import * as readline from "readline/promises";
import { EnumNode, OutputTable } from "./ast_to_data";
import { getAllGlobalState } from "./getAllGlobalKeys";
import * as vscode from "vscode";
import { getNonce } from "../utilities/getNonce";
import { ICONS } from "../markdown/icons";

interface FileInfo {
  directory: string;
  filePath: string;
  filename: string;
}

export async function extractTextFromFile(
  filePath: string | undefined
): Promise<string> {
  try {
    // Verify the path exists and is a file
    if (!filePath) {
      throw new Error(`Path is undefined`);
    }
    const stats = await fs.promises.stat(filePath);
    if (!stats.isFile()) {
      throw new Error(`Path is not a file: ${filePath}`);
    }

    // Use readline for efficient reading, especially for large files
    const fileStream = fs.createReadStream(filePath, { encoding: "utf-8" });
    const rl = readline.createInterface({
      input: fileStream,
      crlfDelay: Infinity,
    });

    const lines: string[] = [];
    for await (const line of rl) {
      lines.push(line);
    }

    return lines.join("\n");
  } catch (error) {
    throw new Error(
      `Failed to read file ${filePath}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

export function safeSheetName(name: string): string {
  return name.replace(/[:\\/?*\[\]]/g, "_").slice(0, 31);
}

/**
 * Reads and returns the contents of a file as text
 * @param filePath Full path to the file
 * @returns Promise with file contents as string
 * @throws Error if file cannot be read
 */
export async function extractTextFromFile_old(
  filePath: string | undefined
): Promise<string> {
  try {
    // Verify the path exists and is a file
    if (!filePath) {
      throw new Error(`Path is undefined`);
    }
    const stats = await fs.promises.stat(filePath);
    if (!stats.isFile()) {
      throw new Error(`Path is not a file: ${filePath}`);
    }

    // Read the file contents with UTF-8 encoding
    return await fs.promises.readFile(filePath, "utf-8");
  } catch (error) {
    throw new Error(
      `Failed to read file ${filePath}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

export async function getFilesByExtension(
  dir: string,
  ext: string
): Promise<FileInfo[]> {
  let results: FileInfo[] = [];
  try {
    // Read the contents of the directory
    const extension = "." + ext;
    const list = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const file of list) {
      const filePath = path.join(dir, file.name);
      if (file.isDirectory()) {
        const nestedResults = await getFilesByExtension(filePath, ext);
        results = results.concat(nestedResults);
      } else if (file.isFile() && path.extname(file.name) === extension) {
        results.push({
          directory: dir, // Directory where the file is located
          /*filename: file.name, // The filename,*/
          filename: path.basename(file.name, extension),
          filePath: filePath,
        });
      }
    }
  } catch (err) {
    console.error(`Error reading directory ${dir}:`, err);
  }
  return results;
}

export const slugify = (str: string) => {
  str = str.replace(/^\s+|\s+$/g, ""); // trim
  str = str.toLowerCase();

  // remove accents, swap ñ for n, etc
  const from = "àáãäâèéëêìíïîòóöôùúüûñç";
  const to = "aaaaaeeeeiiiioooouuuunc";

  for (let i = 0, l = from.length; i < l; i++) {
    str = str.replace(new RegExp(from.charAt(i), "g"), to.charAt(i));
  }

  str = str
    .replace(/[^a-z0-9 -]/g, "") // remove invalid chars
    .replace(/\s+/g, "-") // collapse whitespace and replace by -
    .replace(/-+/g, "-"); // collapse dashes

  return str;
};

export function validateNameIsUnique(context: vscode.ExtensionContext) {
  return async function (name: string) {
    if (name === "") {
      return vscode.l10n.t("Empty value");
    }
    const dictionaries = getAllGlobalState(context)["f4data.list"] as listDico;
    //const config = workspace.getConfiguration("f4data");
    //const dictionaries = config.get("list") as listDico;
    const findDic = dictionaries.find((dict) => dict.name === name);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return findDic !== undefined
      ? vscode.l10n.t("Name is already used")
      : undefined;
  };
}

export function validateLinkExistOrIsUnique(context: vscode.ExtensionContext) {
  return async function (link_sel: string) {
    const link = link_sel;
    const isUrl = isValidURL(link);
    if (!isUrl) {
      const existDir = await directoryExists(link);
      if (existDir) {
        //const config = workspace.getConfiguration("f4data");
        //const dictionaries = config.get("list") as listDico;
        const dictionaries = getAllGlobalState(context)[
          "f4data.list"
        ] as listDico;
        const findDic = dictionaries.find((dict) => dict.link === link);
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return findDic !== undefined
          ? vscode.l10n.t("Link is already assigned to {0}", findDic.name || "")
          : undefined;
      } else {
        return vscode.l10n.t("The directory does not exist");
      }
    } else {
      return vscode.l10n.t("You entered a URL");
    }
  };
}
export function shouldResume() {
  // Could show a notification with the option to resume.
  return new Promise<boolean>((resolve, reject) => {
    // noop
  });
}

export class InputFlowAction {
  static back = new InputFlowAction();
  static cancel = new InputFlowAction();
  static resume = new InputFlowAction();
}

export async function directoryExists(dirPath: string): Promise<boolean> {
  try {
    const stats = await fs.promises.stat(dirPath);
    return stats.isDirectory();
  } catch (err) {
    return false;
  }
}

export function checkFileExists(filePath: string): Promise<boolean> {
  return new Promise((resolve) => {
    fs.access(filePath, fs.constants.F_OK, (err) => {
      resolve(!err);
    });
  });
}

export function checkFileExistsSync(filePath: string): boolean {
  return fs.existsSync(filePath);
}

export async function getAllMarkdownFiles(
  dir: string
): Promise<MarkdownFileInfo[]> {
  let results: MarkdownFileInfo[] = [];
  try {
    // Read the contents of the directory
    const list = await fs.promises.readdir(dir, { withFileTypes: true });

    for (const file of list) {
      const filePath = path.join(dir, file.name);

      if (file.isDirectory()) {
        // If the file is a directory, recursively search it
        const nestedResults = await getAllMarkdownFiles(filePath);
        results = results.concat(nestedResults);
      } else if (file.isFile() && path.extname(file.name) === ".md") {
        // If the file is a Markdown file, add it to the results
        results.push({
          directory: dir, // Directory where the file is located
          filename: file.name, // The filename,
          filePath: filePath,
        });
      }
    }
  } catch (err) {
    console.error(`Error reading directory ${dir}:`, err);
  }

  return results;
}

export async function findAllLastUpdateFiles(
  directories: string[] = []
): Promise<string[]> {
  let results: string[] = [];
  try {
    // Read the contents of the directory
    for (const dir of directories) {
      const list = await fs.promises.readdir(dir, { withFileTypes: true });
      for (const file of list) {
        const filePath = path.join(dir, file.name);
        if (file.isFile() && file.name === "last_update.csv") {
          // If the file is 'last_update.csv', add its path to the results
          results.push(filePath);
        }
      }
    }
  } catch (err) {
    window.showWarningMessage(vscode.l10n.t("Error reading directory: {0}", String(err)));
  }
  return results;
}

export class AddInfoTitleView<T> {
  #myTreeView: TreeView<T>;
  constructor(id_view: string, dataProvider: TreeDataProvider<T>) {
    //in dataProvider i can put any Dataprovider. I will work
    //Most important is id_view
    this.#myTreeView = window.createTreeView(id_view, {
      treeDataProvider: dataProvider,
    });
  }
  setTitle = (title: string) => {
    this.#myTreeView.title = title;
  };
  setMessage = (message: string) => {
    this.#myTreeView.message = message;
  };
  setBadge = async (context: vscode.ExtensionContext) => {
    const config = workspace.getConfiguration("f4data");
    //const dictionaries= config.get("list");
    const dictionaries: listDico | undefined = getAllGlobalState(context)[
      "f4data.list"
    ] as listDico;
    const listLastUpdated = await findAllLastUpdateFiles(
      dictionaries?.map((dic) => dic.link || "")
    );
    if (listLastUpdated.length > 0) {
      const value = listLastUpdated.length;
      const tooltip = `${listLastUpdated.length} updates`;
      this.#myTreeView.badge = { value, tooltip };
    }
  };
  clearTitle = () => {
    this.#myTreeView.title = "";
  };
  clearMessage = () => {
    this.#myTreeView.message = "";
  };
  clearBadge = (value: number, tooltip: string) => {
    this.#myTreeView.badge = undefined;
  };
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const MAPPING_COLUMN_LABELS: Record<string, () => string> = {
  key: () => vscode.l10n.t("Key"),
  description: () => vscode.l10n.t("Description"),
  note: () => vscode.l10n.t("Note"),
};

export function getHtmlForWeb(
  csvData: EnumNode["allEnum"][0]["members"],
  title?: string
): string {
  if (csvData.length === 0) {
    return `<p>${vscode.l10n.t("No data to display. Click on a variable with a map.")}</p>`;
  }
  const fields = Object.keys(csvData[0]);
  const tableRows = csvData
    .map((row) => {
      const cells = fields
        .map((field) => {
          const escaped = escapeHtml((row as Record<string, unknown>)[field]);
          const monospace = field === "key" ? ' class="f4-key-cell"' : "";
          return `<td${monospace} data-original="${escaped}">${escaped}</td>`;
        })
        .join("");
      return `<tr>${cells}</tr>`;
    })
    .join("");

  const headers = fields
    .map((field, idx) => {
      const label = escapeHtml((MAPPING_COLUMN_LABELS[field] ?? (() => field))());
      return `<th data-col="${idx}"><div class="f4-th-inner"><span>${label}</span><span class="f4-sort-icons"><span class="f4-sort-icon" data-dir="asc">${ICONS.chevronUp}</span><span class="f4-sort-icon" data-dir="desc">${ICONS.chevronDown}</span></span></div></th>`;
    })
    .join("");

  const nonce = getNonce();
  return `
  <!DOCTYPE html>
  <html lang="en">
  <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';" />
      <style nonce="${nonce}">
          body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
          input[type="text"] {
              width: calc(100% - 20px);
              margin-right: 20px;
              padding: 8px;
              margin-bottom: 10px;
              font-size: var(--vscode-font-size);
              font-family: var(--vscode-font-family);
              color: var(--vscode-input-foreground);
              background-color: var(--vscode-input-background);
              border: 1px solid var(--vscode-input-border);
              border-radius: 3px;
          }
          .f4-no-results {
              display: none;
              color: var(--vscode-descriptionForeground);
              padding: 8px 0;
          }
          .table-container {
              max-height: calc(100vh - 90px);
              overflow-y: auto;
          }
          table {
              width: 100%;
              border-collapse: collapse;
              background-color: var(--vscode-editor-background);
          }
          th, td {
              padding: 6px 10px;
              text-align: left;
              border: 1px solid var(--vscode-panel-border);
              word-break: break-word;
          }
          th {
              position: sticky;
              top: 0;
              background-color: var(--vscode-editorHoverWidget-background);
              font-weight: bold;
              cursor: pointer;
              user-select: none;
              white-space: nowrap;
          }
          th:hover { background-color: var(--vscode-list-hoverBackground); }
          .f4-th-inner {
              display: flex;
              align-items: center;
              justify-content: space-between;
              gap: 8px;
          }
          .f4-sort-icons {
              display: flex;
              flex-direction: column;
              gap: 1px;
              line-height: 0;
          }
          .f4-sort-icon {
              display: flex;
              color: var(--vscode-descriptionForeground);
              opacity: 0.5;
          }
          .f4-sort-icon.active {
              color: var(--vscode-focusBorder, var(--vscode-textLink-foreground));
              opacity: 1;
          }
          tr:nth-child(even) td {
              background-color: var(--vscode-editorWidget-background, transparent);
          }
          tr:hover td {
              background-color: var(--vscode-list-hoverBackground);
          }
          .f4-key-cell { font-family: var(--vscode-editor-font-family, monospace); }
          mark {
              background: var(--vscode-editor-findMatchHighlightBackground, #ffd33d66);
              color: inherit;
              border-radius: 2px;
          }
      </style>
  </head>
  <body>
  ${
    title && `<h3 style="color: var(--vscode-editor-foreground);">${escapeHtml(title)}</h3>`
  }
      <input type="text" id="filterInput" placeholder="${vscode.l10n.t("Filter mapping...")}" autofocus>
      <p id="noResults" class="f4-no-results">${vscode.l10n.t("No results")}</p>
      <div class="table-container">
      <table id="csvTable">
          <thead>
              <tr>${headers}</tr>
          </thead>
          <tbody>
              ${tableRows}
          </tbody>
      </table>
      </div>
    <script nonce="${nonce}">
      const table = document.getElementById('csvTable');
      const tbody = table.querySelector('tbody');
      const input = document.getElementById('filterInput');
      const noResults = document.getElementById('noResults');
      let filterTimer;

      function applyFilter() {
        const filter = input.value.trim().toLowerCase();
        let anyVisible = false;
        for (const row of tbody.rows) {
          let rowMatches = !filter;
          for (const cell of row.cells) {
            const original = cell.dataset.original || '';
            const lower = original.toLowerCase();
            const idx = filter ? lower.indexOf(filter) : -1;
            if (filter && idx > -1) {
              rowMatches = true;
              cell.innerHTML = original.slice(0, idx) +
                '<mark>' + original.slice(idx, idx + filter.length) + '</mark>' +
                original.slice(idx + filter.length);
            } else {
              cell.innerHTML = original;
            }
          }
          row.style.display = rowMatches ? '' : 'none';
          if (rowMatches) anyVisible = true;
        }
        noResults.style.display = (filter && !anyVisible) ? '' : 'none';
      }

      input.addEventListener('input', () => {
        clearTimeout(filterTimer);
        filterTimer = setTimeout(applyFilter, 150);
      });

      let sortCol = -1;
      let sortAsc = true;
      for (const th of table.querySelectorAll('th')) {
        th.addEventListener('click', () => {
          const col = Number(th.dataset.col);
          sortAsc = sortCol === col ? !sortAsc : true;
          sortCol = col;
          const rows = Array.from(tbody.rows);
          rows.sort((a, b) => {
            const av = (a.cells[col].dataset.original || '').toLowerCase();
            const bv = (b.cells[col].dataset.original || '').toLowerCase();
            return av < bv ? -1 : av > bv ? 1 : 0;
          });
          if (!sortAsc) rows.reverse();
          for (const row of rows) tbody.appendChild(row);
          for (const icon of table.querySelectorAll('.f4-sort-icon')) icon.classList.remove('active');
          th.querySelector('.f4-sort-icon[data-dir="' + (sortAsc ? 'asc' : 'desc') + '"]').classList.add('active');
        });
      }
    </script>
  </body>
  </html>
  `;
}

export function stringEscapeBack(s: string) {
  return s
    ? s
        .replace(/\\/g, "\\\\")
        .replace(/\n/g, "\\n")
        .replace(/\t/g, "\\t")
        .replace(/\v/g, "\\v")
        .replace(/'/g, "\\'")
        .replace(/"/g, '\\"')
        .replace(/[\x00-\x1F\x80-\x9F]/g, hex)
    : s;
  function hex(c: string) {
    var v = "0" + c.charCodeAt(0).toString(16);
    return "\\x" + v.substr(v.length - 2);
  }
}

function findSeparator(line1: string, line2: string): string | null {
  // List of common delimiters
  const delimiters = [",", ";", "\t", "|"];

  // Test each delimiter on both lines
  for (const delimiter of delimiters) {
    const segments1 = splitCSVLine(line1, delimiter);
    const segments2 = splitCSVLine(line2, delimiter);
    if (segments1.length > 1 && segments1.length === segments2.length) {
      return delimiter; // Return the delimiter if both lines split into the same number of parts
    }
  }

  return null; // Return null if no consistent delimiter is found
}
function splitCSVLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let inQuotes = false;
  let current = "";

  for (let i = 0; i < line.length; i++) {
    const char = line[i];

    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === delimiter && !inQuotes) {
      result.push(current);
      current = "";
    } else {
      current += char;
    }
  }

  result.push(current);
  return result;
}
function cleanKeys(object: { [key: string]: any }) {
  Object.keys(object).forEach(function (key) {
    //delete space at the end and beginning of the key
    var newKey = key.trim();
    if (typeof object[key] === "string" || object[key] instanceof String) {
      object[key] = object[key].trim();
    }
    if (object[key] && typeof object[key] === "object") {
      cleanKeys(object[key]);
    }
    if (key !== newKey) {
      object[newKey] = object[key];
      delete object[key];
    }
  });
}

function isValidURL(string: string): boolean {
  const regex = new RegExp(
    "^((https?|ftp):\\/\\/)?" + // Protocol (optional)
      "((([a-zA-Z0-9\\-]+\\.)+[a-zA-Z]{2,})|" + // Domain name
      "localhost|" + // Localhost
      "\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|" + // OR IPv4
      "\\[?[a-fA-F0-9]*:[a-fA-F0-9:]+\\]?)" + // OR IPv6
      "(\\:\\d+)?(\\/[-a-zA-Z0-9@:%_\\+.~#?&//=]*)?" + // Port and path (optional)
      "(\\?[;&a-zA-Z0-9%_\\+.~#?&//=]*)?" + // Query string (optional)
      "(\\#[-a-zA-Z0-9@:%_\\+.~#?&//=]*)?$", // Fragment (optional)
    "i"
  );

  return regex.test(string);
}

interface DirectoryMatchOptions {
  checkExistence?: boolean;
  caseSensitive?: boolean;
}

export function findMatchingDirectory(
  inputPath: string,
  targetVariations: string[],
  options: DirectoryMatchOptions = {}
): string | null {
  // Set default options
  const { caseSensitive = false, checkExistence = true } = options;

  // Step 1: Verify input path exists
  if (checkExistence) {
    try {
      const stats = fs.statSync(inputPath);
      if (!stats.isDirectory()) {
        return null;
      }
    } catch (error) {
      return null;
    }
  }

  // Step 2: Get all folders in the directory
  let subdirectories: string[];
  try {
    const entries = fs.readdirSync(inputPath, { withFileTypes: true });
    subdirectories = entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch (error) {
    return null;
  }

  // Step 3: Check for matching variations
  const normalizedVariations = caseSensitive
    ? targetVariations
    : targetVariations.map((v) => v.toLowerCase());

  for (const dirName of subdirectories) {
    const normalizedDirName = caseSensitive ? dirName : dirName.toLowerCase();

    if (normalizedVariations.includes(normalizedDirName)) {
      const fullPath = path.join(inputPath, dirName);
      if (checkExistence) {
        try {
          if (!fs.statSync(fullPath).isDirectory()) {
            continue;
          }
        } catch (error) {
          continue;
        }
      }

      return fullPath;
    }
  }

  return null;
}

export const sortVars = (
  a: OutputTable["variables"][0],
  b: OutputTable["variables"][0]
) => {
  if (a.cle && !b.cle) {
    return -1;
  }
  if (!a.cle && b.cle) {
    return 1;
  }
  return a.name.localeCompare(b.name);
};

export function addUniqueToArr<T>(arr: T[], obj: T, keys: (keyof T)[]) {
  const exists = arr.some((item) => keys.every((k) => item[k] === obj[k]));
  if (!exists) {
    arr.push(obj);
  }
}
