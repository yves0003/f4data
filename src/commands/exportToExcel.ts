import * as vscode from "vscode";
import * as fs from "fs";
import { getAllGlobalState } from "../helpers/getAllGlobalKeys";
import { parseFileInWorker } from "../workers/parseFileInWorker";
import { EnumNodeElt, OutputTable, RefNode } from "../helpers/ast_to_data";
import path from "path";
import * as XLSX from "xlsx-js-style";
import { safeSheetName } from "../helpers/helpers";
const TABLE_HEADER_COLORS = {
  default: "4F81BD", // blue
  Tables: "F79646", // orange
  Mapp: "9BBB59", // green
};
export async function exportToExcel(
  context: vscode.ExtensionContext,
  dictName?: string,
) {
  let selectedDir: string;
  try {
    const dir = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      openLabel: vscode.l10n.t("Select"),
    });
    if (dir) {
      selectedDir = dir[0].fsPath;
    } else {
      vscode.window.showErrorMessage(vscode.l10n.t("Export to Excel: no directory selected"));
      return undefined;
    }
  } catch (error) {
    vscode.window.showErrorMessage(vscode.l10n.t("Export to Excel: an error occurred"));
    return undefined;
  }

  const dictionaries = getAllGlobalState(context)["f4data.list"] as listDico;
  let dirWithLink = await filterExistingFiles(dictionaries);
  if (dictName) {
    dirWithLink = dirWithLink.filter((dict) => dict.name === dictName);
  }

  if (dirWithLink.length === 0) {
    vscode.window.showErrorMessage(vscode.l10n.t("No valid files to export"));
    return undefined;
  }
  const start = Date.now();
  const errors: any[] = [];
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: vscode.l10n.t("Generating Excel file"),
      cancellable: true,
    },
    async (progress, token) => {
      const totalSteps = dirWithLink.length;
      let step = 0;

      await runWithConcurrency(dirWithLink, 3, async (dirInfo) => {
        if (token.isCancellationRequested) {
          return;
        }
        const result = await exportOneFile(
          dirInfo,
          selectedDir,
          progress,
          token,
        );
        step++;
        progress.report({ increment: (1 / totalSteps) * 100 });
        if (!result.success) {
          errors.push(result);
        }
      });
      progress.report({ message: vscode.l10n.t("Done ✔") });
    },
  );

  if (errors.length) {
    vscode.window.showWarningMessage(
      vscode.l10n.t("Export completed with {0} error(s). Check logs.", errors.length),
    );
  } else {
    const duration = Date.now() - start;
    const exportedLabel = dictName
      ? `${dictName}.xlsx`
      : vscode.l10n.t("All Excel files");
    if (duration < 2000) {
      await delay(2000 - duration);
      vscode.window.showInformationMessage(
        vscode.l10n.t("{0} exported successfully ✔", exportedLabel),
      );
    } else {
      vscode.window.showInformationMessage(
        vscode.l10n.t("{0} exported successfully ✔", exportedLabel),
      );
    }
  }
  // if (dictName) {
  //   dictName = undefined;
  // }
}
async function filterExistingFiles(dictionaries: listDico) {
  const checks = await Promise.all(
    dictionaries.map(async (dic) => {
      if (!dic.link || dic.disable) {
        return null;
      }
      try {
        await fs.promises.access(dic.link, fs.constants.F_OK);
        return dic;
      } catch {
        return null;
      }
    }),
  );

  return checks.filter(Boolean) as listDico;
}
function addBackToSummary(rows: any[][]) {
  rows.unshift([]); // spacer row
  rows.unshift([
    {
      v: "⬅ Back to Summary",
      l: { Target: "#'Summary'!A1" },
    },
  ]);
}
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function getHeaderColor(type: "Tables" | "Mapp" | "Default"): string {
  if (type === "Tables") {
    return TABLE_HEADER_COLORS.Tables;
  }
  if (type === "Mapp") {
    return TABLE_HEADER_COLORS.Mapp;
  }
  return TABLE_HEADER_COLORS.default;
}
async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
) {
  const queue = [...items];
  const workers = Array.from({ length: limit }, async () => {
    while (queue.length) {
      const item = queue.shift();
      if (!item) {
        return;
      }
      await worker(item);
    }
  });

  await Promise.all(workers);
}
async function exportOneFile(
  dirInfo: listDico[0],
  selectedDir: string,
  progress: vscode.Progress<{ message?: string; increment?: number }>,
  token: vscode.CancellationToken,
) {
  try {
    if (token.isCancellationRequested) {
      throw new Error("Cancelled");
    }
    progress.report({ message: `Parsing ${dirInfo.name}` });
    const listTabsInfo = await parseFileInWorker(dirInfo.link!, dirInfo.name!);
    const workbook = XLSX.utils.book_new();

    createSummarySheet(workbook, listTabsInfo);
    createTablesSheet(workbook, listTabsInfo);
    createMappingsSheet(workbook, listTabsInfo);

    const outputPath = path.join(selectedDir, `${listTabsInfo.name}.xlsx`);
    XLSX.writeFile(workbook, outputPath);

    progress.report({ message: vscode.l10n.t("Saved {0}", listTabsInfo.name) });
    return { success: true };
  } catch (error) {
    vscode.window.showErrorMessage(
      vscode.l10n.t("Export failed for {0}", dirInfo.name ?? ""),
    );
    return { success: false, name: dirInfo.name, error };
  }
}
function createSummarySheet(
  workbook: XLSX.WorkBook,
  listTabsInfo: {
    name: string;
    tables: OutputTable[];
    mappings: EnumNodeElt[];
    links: RefNode[];
  },
) {
  const color = getHeaderColor("Default");
  //tab-contents
  const rows: any[][] = [
    [
      { v: "Name", t: "s", s: { fill: { fgColor: { rgb: color } } } },
      { v: "Type", t: "s", s: { fill: { fgColor: { rgb: color } } } },
      { v: "Description", t: "s", s: { fill: { fgColor: { rgb: color } } } },
    ],
  ];
  for (const table of listTabsInfo.tables) {
    rows.push([
      {
        v: table.name,
        l: { Target: `#'${safeSheetName(table.name)}'!A1` },
      },
      "Table",
      table.description,
    ]);
  }
  for (const mapping of listTabsInfo.mappings) {
    rows.push([
      {
        v: mapping.name,
        l: { Target: `#'${mapping.name}'!A1` },
      },
      "Mapping",
      mapping.table,
    ]);
  }
  const summarySheet = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(workbook, summarySheet, "Summary");
}
function createTablesSheet(
  workbook: XLSX.WorkBook,
  listTabsInfo: {
    name: string;
    tables: OutputTable[];
    mappings: EnumNodeElt[];
    links: RefNode[];
  },
) {
  const color = getHeaderColor("Tables");
  for (const table of listTabsInfo.tables) {
    const rows: any[][] = [
      [
        {
          v: "Column Name",
          t: "s",
          s: { fill: { fgColor: { rgb: color } } },
        },
        { v: "Type", t: "s", s: { fill: { fgColor: { rgb: color } } } },
        {
          v: "Primary Key",
          t: "s",
          s: { fill: { fgColor: { rgb: color } } },
        },
        {
          v: "Description",
          t: "s",
          s: { fill: { fgColor: { rgb: color } } },
        },
        {
          v: "Has Mapping",
          t: "s",
          s: { fill: { fgColor: { rgb: color } } },
        },
      ],
    ];
    table.variables.forEach((v) => {
      rows.push([
        v.hasMapping
          ? {
              v: v.name,
              l: { Target: `#'${safeSheetName(v.name)}'!A1` },
              t: "s",
              s: { font: { underline: true } },
            }
          : {
              v: v.name,
              t: "s",
              s: { font: { underline: false } },
            },
        { v: v.typeVar || "" },
        v.cle ? { v: "X" } : { v: "" },
        { v: v.desc || "" },
        v.hasMapping ? { v: "X" } : { v: "" },
      ]);
    });

    addBackToSummary(rows);

    const tableSheet = XLSX.utils.aoa_to_sheet(rows);

    XLSX.utils.book_append_sheet(
      workbook,
      tableSheet,
      safeSheetName(table.name),
    );
  }
}
function createMappingsSheet(
  workbook: XLSX.WorkBook,
  listTabsInfo: {
    name: string;
    tables: OutputTable[];
    mappings: EnumNodeElt[];
    links: RefNode[];
  },
) {
  const color = getHeaderColor("Mapp");
  const allMapping: string[] = [];
  for (const mapping of listTabsInfo.mappings) {
    if (!allMapping.includes(mapping.name)) {
      allMapping.push(mapping.name);
      const rows: any[][] = [
        [
          { v: "Modalities", t: "s", s: { fill: { fgColor: { rgb: color } } } },
          {
            v: "Descriptions",
            t: "s",
            s: { fill: { fgColor: { rgb: color } } },
          },
          { v: "Notes", t: "s", s: { fill: { fgColor: { rgb: color } } } },
        ],
      ];

      for (const m of mapping.members) {
        rows.push([m.key, m.description, m.note]);
      }

      addBackToSummary(rows);

      const ws = XLSX.utils.aoa_to_sheet(rows);
      XLSX.utils.book_append_sheet(workbook, ws, safeSheetName(mapping.name));
    }
  }
}
