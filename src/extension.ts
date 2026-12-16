import * as vscode from "vscode";
import { addAllDictionaries } from "./commands/addDictionaries";
import {
  AddInfoTitleView,
  checkFileExistsSync,
  findMatchingDirectory,
  getAllMarkdownFiles,
  getFilesByExtension,
  sortVars,
} from "./helpers/helpers";
import { find, indexOf as lodashIndexOf } from "lodash";
import { Dictionary, DictionaryProvider } from "./providers/dictionaryProvider";
import path from "path";
import { EnumNodeElt, RefNode } from "./helpers/ast_to_data";
import { DicTabProvider } from "./providers/dicTabProvider";
import { DicTabVarProvider } from "./providers/dicTabVarProvider";
import { OutputTable } from "./helpers/ast_to_data";
import { DocProvider } from "./providers/docProvider";
import { MapProvider } from "./providers/mapProvider";
import { MapPanelDiag } from "./panels/mapPanel";
import { completionItemProvider } from "./providers/completionItemProvider";
import { SearchPanelDiag } from "./panels/searchPanel";
import { updateContextBasedOnConfig } from "./utilities/updateContextBasedOnConfig";
import { parseFileInWorker } from "./workers/parseFileInWorker";
import { jsonToExcelTable } from "./helpers/jsonToExcelTable";
import { refreshDictsDir } from "./commands/refreshDictsDir";
import {
  getAllGlobalState,
  updateGlobalState,
} from "./helpers/getAllGlobalKeys";
import { syncSharedFile } from "./helpers/mcpSync";
import { syncClientsConfig } from "./helpers/clientsSync";
import { syncContextCli, syncMcpServer } from "./helpers/contextCliSync";
import { registerRdDiagnostics } from "./helpers/rdDiagnostics";
import { exportToExcel } from "./commands/exportToExcel";
import { exportDocToWord } from "./commands/exportDocToWord";
import { DictionaryPrivDec } from "./providers/dictionaryPrivDec";
import { VariableDocDec } from "./providers/variableDocDec";
import { DocPanelDiag } from "./panels/docPanel";
import { saveKnowledgeBase } from "./helpers/knowledgeBase";
import { mkdir, writeFile } from "fs/promises";
import { existsSync, statSync } from "fs";
import { homedir } from "os";

interface State {
  title: string;
  name: string;
  link: string;
}
type keytouse = "name" | "link";
const upsert = function (
  arr: listDico,
  keyToUse: keytouse,
  newval: Partial<listDico[0]>,
) {
  let key: { [x: string]: string } = {};
  if (newval[keyToUse] !== undefined) {
    key[keyToUse] = newval[keyToUse];
    const match = find(arr, key);
    if (match) {
      const index = lodashIndexOf(arr, find(arr, key));
      arr.splice(index, 1, newval);
    } else {
      arr.push(newval);
    }
  }
  return arr.sort((a, b) => {
    if ((a.name || "") < (b.name || "")) {
      return -1;
    } else {
      return 1;
    }
  });
};

export async function activate(context: vscode.ExtensionContext) {
  let selectedDic: OutputTable[] = [];
  let selectedTab: string = "";
  let allMappDic: EnumNodeElt[];
  let listTabsInfo: {
    name: string;
    tables: OutputTable[];
    mappings: EnumNodeElt[];
    links: RefNode[];
  } = { name: "", tables: [], mappings: [], links: [] };
  let listVarTabsInfo: OutputTable | undefined;
  let currentDictDir: string = "";
  const dictionaryProvider = new DictionaryProvider(context);
  void (async () => {
    const mcpServerPath =
      (await syncMcpServer(
        context.extensionPath,
        context.extension.packageJSON.version,
      )) ||
      path.join(
        context.extensionPath,
        "packages",
        "mcp-server",
        "dist",
        "index.js",
      );
    await syncClientsConfig(mcpServerPath);
  })();
  void syncContextCli(context.extensionPath, context.extension.packageJSON.version);
  registerRdDiagnostics(context);
  const dictionaryPrivDec = new DictionaryPrivDec(context);
  const dicListView = vscode.window.createTreeView("dic-list", {
    treeDataProvider: dictionaryProvider,
  });
  dictionaryProvider.setView(dicListView);
  const dicTabProvider = new DicTabProvider();
  const dicTabVarProvider = new DicTabVarProvider();
  const dicTabView = vscode.window.createTreeView("dic-tabs", {
    treeDataProvider: dicTabProvider,
  });
  dicTabProvider.setView(dicTabView);
  const dicVarView = vscode.window.createTreeView("dic-vars", {
    treeDataProvider: dicTabVarProvider,
  });
  dicTabVarProvider.setView(dicVarView);
  const docProvider = new DocProvider();
  const mapProvider = new MapProvider();
  const title_tab = new AddInfoTitleView("dic-tabs", dicTabProvider);
  const title_var = new AddInfoTitleView("dic-vars", dicTabVarProvider);

  const dictDecoration =
    vscode.window.registerFileDecorationProvider(dictionaryPrivDec);
  const variableDocDecoration = vscode.window.registerFileDecorationProvider(
    new VariableDocDec(),
  );
  const displayMapOnView = vscode.window.registerWebviewViewProvider(
    mapProvider.viewType,
    mapProvider,
  );
  const refreshAll = vscode.commands.registerCommand(
    "f4data.refreshAll",
    async () => {
      const listDict = await refreshDictsDir(context);
      if (listDict) {
        dictionaryProvider.setData([]);
        dicTabProvider.setData([]);
        dicTabVarProvider.setData([]);
        docProvider.setData([]);
        mapProvider.setDataAndUpdateContent([], "");
        title_tab.setTitle(vscode.l10n.t("Tables"));
        title_var.setTitle(vscode.l10n.t("Variables"));
        selectedDic = [];
        selectedTab = "";
        listVarTabsInfo = undefined;
        listTabsInfo = { name: "", tables: [], mappings: [], links: [] };
        vscode.window.showInformationMessage(vscode.l10n.t("Refreshed!"));
        vscode.commands.executeCommand(
          "workbench.action.focusActiveEditorGroup",
        );
        //dictionaryProvider.refresh();
      } else {
        vscode.window.showErrorMessage(vscode.l10n.t("Error: refresh failed!"));
      }
    },
  );
  const commandExportToExcel = vscode.commands.registerCommand(
    "f4data.exportToExcel",
    async (dicItem?: Dictionary) => {
      await exportToExcel(context, dicItem?.label);
    },
  );
  const commandExportAllToExcel = vscode.commands.registerCommand(
    "f4data.exportAllToExcel",
    async () => {
      await exportToExcel(context);
    },
  );
  const commandExportDocToWord = vscode.commands.registerCommand(
    "f4data.exportDocToWord",
    async (docPath: string, dictionaryName: string) => {
      await exportDocToWord(docPath, dictionaryName);
    },
  );
  const commandAddDictionaries = vscode.commands.registerCommand(
    "f4data.addDictionaries",
    async () => {
      const state = {} as Partial<State>;
      state.link = await addAllDictionaries();
      if (!state.link) {
        return;
      }
      const list_dics = await getFilesByExtension(state.link, "rd");
      const list_snippet = await getFilesByExtension(state.link, "json");
      const snippetLanguageMarkers: Record<string, string> = {
        sas: "sas",
        python: "python",
      };
      const detectedSnippets = Object.fromEntries(
        Object.entries(snippetLanguageMarkers)
          .map(([language, marker]) => {
            const match = list_snippet.find((e) =>
              e.filename.toLowerCase().includes(marker),
            );
            return match ? [language, match.filePath] : undefined;
          })
          .filter((entry): entry is [string, string] => entry !== undefined),
      );
      //const savedDictionaries = config.get("list") as listDico;
      const savedDictionaries = (getAllGlobalState(context)["f4data.list"] ||
        []) as listDico;
      for (const dict of list_dics) {
        const dictToAdd = {
          name: dict.filename,
          link: dict.filePath,
          disable: false,
        };
        // await config.update(
        //   "list",
        //   upsert(savedDictionaries, "name", dictToAdd),
        //   vscode.ConfigurationTarget.Global
        // );
        const globalStateUpdate = updateGlobalState(context);
        await globalStateUpdate(
          "f4data.list",
          upsert(savedDictionaries, "name", dictToAdd),
        );
      }
      void syncSharedFile(
        getAllGlobalState(context)["f4data.list"] as listDico,
      );
      if (Object.keys(detectedSnippets).length > 0) {
        const globalStateUpdate = updateGlobalState(context);
        const existingSnippets = (getAllGlobalState(context)["f4data.snippets"] ||
          {}) as Record<string, string>;
        await globalStateUpdate("f4data.snippets", {
          ...existingSnippets,
          ...detectedSnippets,
        });
        vscode.window.showInformationMessage(
          vscode.l10n.t("Snippets updated. Please reload the window to apply."),
        );
      }
      dictionaryProvider.refresh();
    },
  );
  // Shared by the tree click handler and the markdown "reveal in sidebar"
  // command, so both go through the exact same load path. Returns whether
  // `dicItem` ends up the active dictionary (already was, or loaded fine).
  // Checked on every call (even re-clicking the already-active dictionary)
  // so a .rd file deleted from disk is caught instead of surfacing as a raw
  // worker ENOENT error — see parserWorker.ts's unguarded createReadStream.
  async function loadDictionary(dicItem: Dictionary): Promise<boolean> {
    const selectDicLink = dictionaryProvider.on_item_clicked(dicItem);
    if (!selectDicLink || !existsSync(selectDicLink)) {
      vscode.window.showErrorMessage(
        vscode.l10n.t(
          "Dictionary '{0}' no longer exists on disk and was removed from the list",
          dicItem.label,
        ),
      );
      const dictionaries = (getAllGlobalState(context)["f4data.list"] ||
        []) as listDico;
      const remaining = dictionaries.filter((d) => d.name !== dicItem.label);
      await updateGlobalState(context)("f4data.list", remaining);
      void syncSharedFile(remaining);
      dictionaryProvider.refresh();
      if (listTabsInfo.name === dicItem.label) {
        // The vanished dictionary was the one currently displayed —
        // nothing left on disk to back its tables/variables/docs either.
        dicTabProvider.setData([]);
        dicTabVarProvider.setData([]);
        docProvider.setData([]);
        mapProvider.setDataAndUpdateContent([], "");
        title_tab.setTitle(vscode.l10n.t("Tables"));
        title_var.setTitle(vscode.l10n.t("Variables"));
        selectedDic = [];
        selectedTab = "";
        listVarTabsInfo = undefined;
        listTabsInfo = { name: "", tables: [], mappings: [], links: [] };
        currentDictDir = "";
        if (
          MapPanelDiag.currentPanel?.getTitle() === `graph : ${dicItem.label}`
        ) {
          MapPanelDiag.currentPanel?.dispose();
        }
        if (
          SearchPanelDiag.currentPanel?.getTitle() ===
          `search : ${dicItem.label}`
        ) {
          SearchPanelDiag.currentPanel?.dispose();
        }
      }
      return false;
    }
    if (listTabsInfo.name !== dicItem.label) {
      dicTabProvider.setData([]);
      dicTabVarProvider.setData([]);
      docProvider.setData([]);
      mapProvider.setDataAndUpdateContent([], "");
      dictionaryProvider.setLoading(dicItem.label, true);
      try {
        listTabsInfo = await parseFileInWorker(selectDicLink, dicItem.label);
      } finally {
        dictionaryProvider.setLoading(dicItem.label, false);
      }
      currentDictDir = path.dirname(selectDicLink || "");
      selectedTab = "";
      dicTabProvider.setLink(currentDictDir);
      dicTabProvider.setData(
        listTabsInfo.tables.sort((a, b) => a.name.localeCompare(b.name)),
      );
      title_tab.setTitle(
        listTabsInfo.tables.length > 0
          ? vscode.l10n.t("Tables ({0})", listTabsInfo.tables.length)
          : vscode.l10n.t("Tables"),
      );
      title_var.setTitle(vscode.l10n.t("Variables"));
      listVarTabsInfo = undefined;
      selectedDic = listTabsInfo.tables;
      allMappDic = listTabsInfo.mappings;

      const docFolder = findMatchingDirectory(
        currentDictDir,
        ["documents", "docs", "doc", "document"],
        { caseSensitive: false },
      );
      if (docFolder) {
        const listDocs = await getAllMarkdownFiles(docFolder);
        docProvider.setData(
          listDocs.sort((a, b) => a.filename.localeCompare(b.filename)),
        );
      } else {
        docProvider.setData([]);
      }
      dictionaryProvider.revealItem(dicItem.label);
    }
    return listTabsInfo.name === dicItem.label;
  }
  // Shared by the tree click handler and the "reveal in sidebar" command.
  // Returns whether `tableLabel` ends up the selected table.
  function selectTable(tableLabel: string): boolean {
    if (selectedTab === tableLabel) {
      return true;
    }
    if (selectedDic.length === 0) {
      return false;
    }
    listVarTabsInfo = selectedDic.find((dict) => dict.name === tableLabel);
    if (!listVarTabsInfo) {
      selectedTab = "";
      dicTabVarProvider.setData([]);
      vscode.window.showWarningMessage(
        vscode.l10n.t("No variables for: {0}", tableLabel),
      );
      return false;
    }
    selectedTab = tableLabel;
    dicTabVarProvider.setLink(currentDictDir, tableLabel);
    dicTabVarProvider.setData(listVarTabsInfo.variables.sort(sortVars));
    title_var.setTitle(
      listVarTabsInfo.variables.length > 0
        ? vscode.l10n.t("Variables ({0})", listVarTabsInfo.variables.length)
        : vscode.l10n.t("Variables"),
    );
    return true;
  }
  const commandClickOnDicItem = vscode.commands.registerCommand(
    "f4data.clickOnDicItem",
    async (dicItem: Dictionary) => {
      await loadDictionary(dicItem);
    },
  );
  const commandClickOnTable = vscode.commands.registerCommand(
    "f4data.clickOnTable",
    async (item) => {
      selectTable(item.label);
    },
  );
  const revealInSidebar = vscode.commands.registerCommand(
    "f4data.revealInSidebar",
    async (dictionary: string, table?: string, variable?: string) => {
      const dictionaries = (getAllGlobalState(context)["f4data.list"] ||
        []) as listDico;
      const dictInfo = dictionaries.find((dic) => dic.name === dictionary);
      if (!dictInfo) {
        vscode.window.showWarningMessage(
          vscode.l10n.t("Dictionary not found: {0}", dictionary),
        );
        return;
      }
      const dicItem = new Dictionary(
        dictInfo.name || "",
        dictInfo.disable,
        dictInfo.work_dir,
      );
      const loaded = await loadDictionary(dicItem);
      if (!loaded) {
        vscode.window.showWarningMessage(
          vscode.l10n.t("Could not load dictionary: {0}", dictionary),
        );
        return;
      }
      dictionaryProvider.revealItem(dictionary);
      if (!table) {
        return;
      }
      if (!selectTable(table)) {
        return;
      }
      dicTabProvider.revealItem(table);
      if (!variable) {
        return;
      }
      if (!dicTabVarProvider.revealItem(variable)) {
        vscode.window.showWarningMessage(
          vscode.l10n.t(
            "Variable '{0}' not found in table '{1}'",
            variable,
            table,
          ),
        );
      }
    },
  );
  // Lets a doc .md link open any path on disk, e.g.
  // command:f4data.openFolder?["/absolute/path"] or, relative to the
  // currently loaded dictionary, command:f4data.openFolder?["Documents"].
  // Whether it's a folder or a file is decided with fs.statSync, never
  // guessed from the path's shape — a folder can be named "archive.pdf"
  // just as well as a real file can. revealFileInOS is a VS Code API
  // command, not a shell spawn, so folders already work the same way on
  // Windows/macOS/Linux; a .md file opens in our own viewer, anything else
  // is handed to the OS's default application for that file type.
  const openFolder = vscode.commands.registerCommand(
    "f4data.openFolder",
    async (folderPath: string) => {
      const resolved = path.isAbsolute(folderPath)
        ? folderPath
        : path.resolve(currentDictDir || "", folderPath);
      if (!existsSync(resolved)) {
        vscode.window.showWarningMessage(
          vscode.l10n.t("Path not found: {0}", folderPath),
        );
        return;
      }
      if (statSync(resolved).isDirectory()) {
        await vscode.commands.executeCommand(
          "revealFileInOS",
          vscode.Uri.file(resolved),
        );
        return;
      }
      if (path.extname(resolved).toLowerCase() === ".md") {
        DocPanelDiag.render(resolved, listTabsInfo.name, context.extensionUri);
        return;
      }
      await vscode.env.openExternal(vscode.Uri.file(resolved));
    },
  );
  const displayDoc = vscode.commands.registerCommand(
    "f4data.clickOnDoc",
    async (item) => {
      if (item.filePath) {
        DocPanelDiag.render(
          item.filePath,
          listTabsInfo.name,
          context.extensionUri,
        );
      } else {
        vscode.window.showWarningMessage(
          vscode.l10n.t("No markdown file associated with this item."),
        );
      }
    },
  );
  const copyVarVal = vscode.commands.registerCommand(
    "f4data.copyVarVal",
    (item) => {
      if (item && item.label) {
        vscode.env.clipboard.writeText(item.valName);
        vscode.window.showInformationMessage(vscode.l10n.t("Copied"));
      } else {
        vscode.window.showWarningMessage(vscode.l10n.t("No label to copy."));
      }
    },
  );
  const toggleCopyActivation =
    (status: boolean) => async (item: Dictionary) => {
      if (!item?.label) {
        return;
      }
      const dictionaries = getAllGlobalState(context)[
        "f4data.list"
      ] as listDico;

      const updated = dictionaries.map((dict) =>
        dict.name === item.label ? { ...dict, disable: status } : dict,
      );

      const globalStateUpdate = updateGlobalState(context);
      await globalStateUpdate("f4data.list", updated);
      void syncSharedFile(updated);
      const uri = vscode.Uri.parse(
        `f4data-dictionary:/${encodeURIComponent(item.label)}`,
      );
      dictionaryProvider.refresh();
      dictionaryPrivDec.refresh(uri);
    };
  const deleteDictionary = vscode.commands.registerCommand(
    "f4data.deleteAdict",
    async (item) => {
      await dictionaryProvider.on_delete_item(item);
      dictionaryProvider.refresh();
      //statusBarItem.hide();
      dicTabProvider.setData([]);
      dicTabVarProvider.setData([]);
      docProvider.setData([]);
      title_var.setTitle(vscode.l10n.t("Variables"));
      title_tab.setTitle(vscode.l10n.t("Tables"));
      selectedTab = "";
      if (MapPanelDiag.currentPanel?.getTitle() === `graph : ${item.label}`) {
        MapPanelDiag.currentPanel?.dispose();
      }
      if (
        SearchPanelDiag.currentPanel?.getTitle() === `search : ${item.label}`
      ) {
        SearchPanelDiag.currentPanel?.dispose();
      }
      await toggleCopyActivation(false)(item);
      //mapProvider.updateContent([], "");
    },
  );
  const openWorkDir = vscode.commands.registerCommand(
    "f4data.openWorkDir",
    async (item: Dictionary) => {
      await dictionaryProvider.on_open_work_dir(item);
      dictionaryProvider.refresh();
    },
  );
  const deactivateCopy = vscode.commands.registerCommand(
    "f4data.deactivateCopy",
    toggleCopyActivation(true),
  );
  const activateCopy = vscode.commands.registerCommand(
    "f4data.activateCopy",
    toggleCopyActivation(false),
  );
  const displayMapOnClick = vscode.commands.registerCommand(
    "f4data.displayMap",
    async (item) => {
      if (selectedDic.length > 0 && allMappDic.length > 0) {
        const selectedMapp = allMappDic.find(
          (e) => e.name.toLowerCase() === item.valName.toLowerCase(),
        );
        if (selectedMapp && selectedMapp.members.length > 0) {
          mapProvider.setDataAndUpdateContent(
            selectedMapp.members,
            item.valName,
          );
        } else {
          vscode.window.showErrorMessage(
            vscode.l10n.t("Mapping values are not defined"),
          );
        }
        vscode.commands.executeCommand("mappingApanel.focus");
      } else {
        vscode.window.showErrorMessage(vscode.l10n.t("Dictionary not defined"));
      }
    },
  );
  const addWorkDir = vscode.commands.registerCommand(
    "f4data.addWorkDir",
    async (item) => {
      await dictionaryProvider.on_update_work_dir(item);
      dictionaryProvider.refresh();
      vscode.window.showInformationMessage(vscode.l10n.t("Directory added"));
    },
  );
  const updateWorkDir = vscode.commands.registerCommand(
    "f4data.updateWorkDir",
    async (item) => {
      await dictionaryProvider.on_update_work_dir(item);
      dictionaryProvider.refresh();
      vscode.window.showInformationMessage(vscode.l10n.t("Directory updated"));
    },
  );
  const clickOnVar = vscode.commands.registerCommand(
    "f4data.clickOnVar",
    () => {
      mapProvider.setDataAndUpdateContent([], "");
    },
  );
  const displayDiagramPage = vscode.commands.registerCommand(
    "f4data.mapWebview",
    async (dicItem: Dictionary) => {
      if (listTabsInfo.name !== dicItem.label) {
        await vscode.commands.executeCommand(dicItem.command.command, dicItem);
      }
      if (
        MapPanelDiag.currentPanel?.getTitle() !== `graph : ${dicItem.label}`
      ) {
        listTabsInfo.tables.sort((a, b) => a.name.localeCompare(b.name));
      }
      MapPanelDiag.render(context.extensionUri, dicItem, listTabsInfo);
    },
  );
  const displaySearchPage = vscode.commands.registerCommand(
    "f4data.searchWebview",
    async (dicItem: Dictionary) => {
      if (listTabsInfo.name !== dicItem.label) {
        await vscode.commands.executeCommand(dicItem.command.command, dicItem);
      }
      if (
        SearchPanelDiag.currentPanel?.getTitle() !== `search : ${dicItem.label}`
      ) {
        listTabsInfo.tables.sort((a, b) => a.name.localeCompare(b.name));
      }
      SearchPanelDiag.render(context.extensionUri, dicItem, listTabsInfo);
    },
  );
  const copyTableToCSV = vscode.commands.registerCommand(
    "f4data.copyTableToCSV",
    async () => {
      const tableToCopy = listTabsInfo.tables.map((table) => ({
        name: table.name,
        description: table.description,
      }));
      const table = jsonToExcelTable(tableToCopy);
      try {
        if (table === "") {
          vscode.window.showErrorMessage(
            vscode.l10n.t("Failed to copy: no tables"),
          );
        } else {
          await vscode.env.clipboard.writeText(table);
          vscode.window.showInformationMessage(vscode.l10n.t("Copied"));
        }
      } catch (err) {
        vscode.window.showErrorMessage(
          vscode.l10n.t("Failed to copy: {0}", String(err)),
        );
      }
    },
  );
  const copyVarsToCSV = vscode.commands.registerCommand(
    "f4data.copyVarsToCSV",
    async () => {
      if (listVarTabsInfo !== undefined) {
        const tableToCopy = listVarTabsInfo.variables.map((val) => ({
          name: val.name,
          description: val.desc,
        }));
        const table = jsonToExcelTable(tableToCopy);
        try {
          await vscode.env.clipboard.writeText(table);
          vscode.window.showInformationMessage(vscode.l10n.t("Copied"));
        } catch (err) {
          vscode.window.showErrorMessage(
            vscode.l10n.t("Failed to copy: {0}", String(err)),
          );
        }
      } else {
        vscode.window.showErrorMessage(
          vscode.l10n.t("Failed to copy: no variables"),
        );
      }
    },
  );
  const viewDocOnTable = vscode.commands.registerCommand(
    "f4data.viewDocOnTable",
    async (item) => {
      DocPanelDiag.render(
        item.docLink,
        listTabsInfo.name,
        context.extensionUri,
      );
    },
  );
  const createVarDoc = vscode.commands.registerCommand(
    "f4data.createVarDoc",
    async (item) => {
      const canCreateDoc = vscode.workspace
        .getConfiguration("f4data")
        .get<boolean>("variables.canCreateDoc", false);
      if (!canCreateDoc) {
        // The menu entry is already hidden via the matching `when` clause
        // (config.f4data.variables.canCreateDoc) — this guards the command
        // itself, since a hidden menu entry doesn't stop the command from
        // being run directly (e.g. via the Command Palette).
        vscode.window.showWarningMessage(
          vscode.l10n.t(
            "Creating variable documentation is disabled. Enable it in Settings (f4data.variables.canCreateDoc) to use this.",
          ),
        );
        return;
      }
      if (!item?.docLink) {
        vscode.window.showErrorMessage(
          vscode.l10n.t(
            "Cannot determine the documentation path for this variable.",
          ),
        );
        return;
      }
      try {
        await mkdir(path.dirname(item.docLink), { recursive: true });
        if (!checkFileExistsSync(item.docLink)) {
          await writeFile(item.docLink, "", "utf-8");
        }
        const doc = await vscode.workspace.openTextDocument(item.docLink);
        await vscode.window.showTextDocument(doc);
        dicTabVarProvider.refresh();
      } catch (err) {
        vscode.window.showErrorMessage(
          vscode.l10n.t("Failed to create documentation: {0}", String(err)),
        );
      }
    },
  );
  const openSearchFromExplorer = vscode.commands.registerCommand(
    "f4data.openSearchFromExplorer",
    async (uri: vscode.Uri) => {
      const filePath = uri.fsPath;
      const label = path.basename(filePath, ".rd");
      listTabsInfo = await parseFileInWorker(filePath, label);
      listTabsInfo.tables.sort((a, b) => a.name.localeCompare(b.name));
      SearchPanelDiag.render(context.extensionUri, { label }, listTabsInfo);
    },
  );
  const openMapFromExplorer = vscode.commands.registerCommand(
    "f4data.openMapFromExplorer",
    async (uri: vscode.Uri) => {
      const filePath = uri.fsPath;
      const label = path.basename(filePath, ".rd");
      listTabsInfo = await parseFileInWorker(filePath, label);
      listTabsInfo.tables.sort((a, b) => a.name.localeCompare(b.name));
      MapPanelDiag.render(context.extensionUri, { label }, listTabsInfo);
    },
  );
  const generateContext = vscode.commands.registerCommand(
    "f4data.generateContext",
    async () => {
      await saveKnowledgeBase(getAllGlobalState(context)["f4data.list"]);
      await vscode.window.showInformationMessage(vscode.l10n.t("Context saved"));
    },
  );
  const openSettings = vscode.commands.registerCommand("f4data.openSettings", async () => {
    await vscode.commands.executeCommand("workbench.action.openSettings", "@ext:yves0003.f4data");
  });
  // Shows the config snippet to register f4data's MCP server (the stable
  // ~/.f4data/mcp-server.mjs path synced by syncMcpServer) in a client this
  // extension doesn't configure automatically on its own (clientsSync.ts
  // only knows about Continue and VS Code Copilot).
  const configureMcp = vscode.commands.registerCommand(
    "f4data.configureMcp",
    async () => {
      const serverPath = path.join(homedir(), ".f4data", "mcp-server.mjs");
      const formats: {
        label: string;
        description: string;
        language: string;
        snippet: string;
      }[] = [
        {
          label: vscode.l10n.t("JSON"),
          description: vscode.l10n.t(
            "Claude Desktop, Cursor, VS Code (settings.json), Continue (config.json)...",
          ),
          language: "json",
          snippet: JSON.stringify(
            { mcpServers: { f4data: { command: "node", args: [serverPath] } } },
            null,
            2,
          ),
        },
        {
          label: vscode.l10n.t("YAML"),
          description: vscode.l10n.t("Continue (config.yaml)"),
          language: "yaml",
          snippet: `mcpServers:\n  - name: f4data\n    command: node\n    args:\n      - "${serverPath}"`,
        },
        {
          label: vscode.l10n.t("Path only"),
          description: serverPath,
          language: "plaintext",
          snippet: serverPath,
        },
      ];
      const picked = await vscode.window.showQuickPick(
        formats.map((format) => ({
          label: format.label,
          description: format.description,
          format,
        })),
        {
          placeHolder: vscode.l10n.t(
            "Choose the config format for your MCP client",
          ),
        },
      );
      if (!picked) {
        return;
      }
      await vscode.env.clipboard.writeText(picked.format.snippet);
      const doc = await vscode.workspace.openTextDocument({
        content: picked.format.snippet,
        language: picked.format.language,
      });
      await vscode.window.showTextDocument(doc, { preview: false });
      vscode.window.showInformationMessage(
        vscode.l10n.t(
          "Copied to clipboard — paste it into your MCP client's configuration.",
        ),
      );
    },
  );
  context.subscriptions.push(dicTabView);
  context.subscriptions.push(dicVarView);
  context.subscriptions.push(revealInSidebar);
  context.subscriptions.push(openFolder);
  context.subscriptions.push(copyVarVal);
  context.subscriptions.push(displayDoc);
  context.subscriptions.push(refreshAll);
  context.subscriptions.push(clickOnVar);
  context.subscriptions.push(openWorkDir);
  context.subscriptions.push(updateWorkDir);
  context.subscriptions.push(addWorkDir);
  context.subscriptions.push(deleteDictionary);
  context.subscriptions.push(commandAddDictionaries);
  context.subscriptions.push(commandClickOnDicItem);
  context.subscriptions.push(commandClickOnTable);
  context.subscriptions.push(displayMapOnClick);
  context.subscriptions.push(displayMapOnView);
  context.subscriptions.push(displayDiagramPage);
  context.subscriptions.push(displaySearchPage);
  context.subscriptions.push(copyTableToCSV);
  context.subscriptions.push(copyVarsToCSV);
  context.subscriptions.push(viewDocOnTable);
  context.subscriptions.push(createVarDoc);
  context.subscriptions.push(commandExportToExcel);
  context.subscriptions.push(commandExportAllToExcel);
  context.subscriptions.push(commandExportDocToWord);
  context.subscriptions.push(deactivateCopy);
  context.subscriptions.push(activateCopy);
  context.subscriptions.push(completionItemProvider(context));
  context.subscriptions.push(dictDecoration);
  context.subscriptions.push(variableDocDecoration);
  context.subscriptions.push(openSearchFromExplorer);
  context.subscriptions.push(openMapFromExplorer);
  context.subscriptions.push(generateContext);
  context.subscriptions.push(openSettings);
  context.subscriptions.push(configureMcp);

  vscode.window.registerTreeDataProvider("dic-list", dictionaryProvider);
  vscode.window.registerTreeDataProvider("dic-docs", docProvider);

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("f4data.snippets")) {
        vscode.window.showInformationMessage(
          vscode.l10n.t("Snippets updated. Please reload the window to apply."),
        );
      }
    }),
  );

  return {
    extendMarkdownIt(md: any) {
      return md
        .use(require("markdown-it-collapsible"))
        .use(require("markdown-it-highlightjs"));
      //.use(require("markdown-it-prism"))
    },
  };
}

// This method is called when your extension is deactivated
export async function deactivate(): Promise<void> {
  //const config = vscode.workspace.getConfiguration("f4data");
  //await config.update("list", [], vscode.ConfigurationTarget.Global);
}
