import {
  EventEmitter,
  ThemeIcon,
  TreeDataProvider,
  TreeItem,
  window,
  Event,
  env,
  Uri,
  TreeView,
} from "vscode";
import { directoryExists, validateNameIsUnique } from "../helpers/helpers";
import * as vscode from "vscode";
import {
  getAllGlobalState,
  updateGlobalState,
} from "../helpers/getAllGlobalKeys";
import { syncSharedFile } from "../helpers/mcpSync";
import { getDictionaryDesc } from "../helpers/getDictionaryDesc";
import { stat } from "fs/promises";

const DESC_DISPLAY_MAX_LENGTH = 60;

export class Dictionary extends TreeItem {
  constructor(
    public readonly label: string,
    public readonly disable?: boolean,
    public readonly workDir?: string,
    public readonly parent?: Dictionary,
    public readonly isLoading?: boolean,
    public readonly desc?: string,
  ) {
    super(label);
    this.resourceUri = Uri.parse(
      `f4data-dictionary:/${encodeURIComponent(label)}`,
    );
    this.description =
      desc && desc.length > DESC_DISPLAY_MAX_LENGTH
        ? `${desc.slice(0, DESC_DISPLAY_MAX_LENGTH)}…`
        : desc;
    this.tooltip = isLoading
      ? `${label} (loading…)`
      : desc
        ? `${label}\n${desc}`
        : label;
    this.iconPath = isLoading
      ? new ThemeIcon("loading~spin")
      : disable
        ? new ThemeIcon(
            "database",
            new vscode.ThemeColor("activityBar.inactiveForeground"),
          )
        : new ThemeIcon("database");
    this.contextValue = [
      "dictionary",
      disable ? "inactive" : "active",
      workDir && workDir !== "" ? "hasWorkDir" : "noWorkDir",
    ].join(":");
  }
  command = {
    title: "selected dictionary clicked",
    command: "f4data.clickOnDicItem",
    arguments: [this],
  };
}

export class DictionaryProvider implements TreeDataProvider<Dictionary> {
  private view?: TreeView<Dictionary>;
  data: Dictionary[];
  private context: vscode.ExtensionContext;
  private loadingLabels = new Set<string>();
  private descCache = new Map<string, { mtimeMs: number; desc: string }>();

  constructor(context: vscode.ExtensionContext) {
    this.context = context;
    const dictionaries = this.getDictionaryInfos();
    if (dictionaries && dictionaries.length > 0) {
      this.data = dictionaries.map(
        (dico) => new Dictionary(dico.name || "", dico.disable, dico.work_dir),
      );
    } else {
      this.data = [];
    }
    void syncSharedFile(dictionaries || []);
  }

  private _onDidChangeTreeData: EventEmitter<
    Dictionary | undefined | null | void
  > = new EventEmitter<Dictionary | undefined | null | void>();
  readonly onDidChangeTreeData: Event<Dictionary | undefined | null | void> =
    this._onDidChangeTreeData.event;

  private getDictionaryInfos() {
    const dictionaries = getAllGlobalState(this.context)[
      "f4data.list"
    ] as listDico;
    return dictionaries;
  }
  // Toggles the spinning loader icon on a dictionary while it's parsing a
  // (potentially large) .rd file in the background worker.
  setLoading(label: string, isLoading: boolean): void {
    if (isLoading) {
      this.loadingLabels.add(label);
    } else {
      this.loadingLabels.delete(label);
    }
    this._onDidChangeTreeData.fire();
  }
  // Reads the @desc of a dictionary's .rd file, cached by mtime so an
  // unchanged file is never re-read/re-tokenized on every tree refresh.
  private async getDescFor(dico: { link?: string }): Promise<string> {
    if (!dico.link) return "";
    try {
      const info = await stat(dico.link);
      const cached = this.descCache.get(dico.link);
      if (cached && cached.mtimeMs === info.mtimeMs) {
        return cached.desc;
      }
      const desc = await getDictionaryDesc(dico.link);
      this.descCache.set(dico.link, { mtimeMs: info.mtimeMs, desc });
      return desc;
    } catch {
      return "";
    }
  }
  getTreeItem(element: Dictionary): Dictionary {
    return element;
  }
  getChildren(element?: Dictionary): Thenable<Dictionary[]> {
    if (element) {
      return Promise.resolve([element]);
    } else {
      const dictionaries = this.getDictionaryInfos();
      if (dictionaries && dictionaries.length > 0) {
        return Promise.all(
          dictionaries.map(async (dico) => {
            const desc = await this.getDescFor(dico);
            return new Dictionary(
              dico.name || "",
              dico.disable,
              dico.work_dir,
              undefined,
              this.loadingLabels.has(dico.name || ""),
              desc,
            );
          }),
        );
      } else {
        window.showInformationMessage(vscode.l10n.t("Workspace has no dictionary"));
        return Promise.resolve([]);
      }
    }
  }
  getParent(element: Dictionary): Dictionary | undefined {
    return element.parent;
  }
  setData(data: Dictionary[] | undefined): void {
    if (data && data.length === 0) {
      this.data = [];
      this._onDidChangeTreeData.fire();
    } else {
      const dictionaries = this.getDictionaryInfos();
      if (dictionaries && dictionaries.length > 0) {
        let newData = dictionaries.map(
          (dico) =>
            new Dictionary(dico.name || "", dico.disable, dico.work_dir),
        );
        if (newData.length !== this.data.length) {
          this.data = newData;
          this._onDidChangeTreeData.fire();
        }
      }
    }
  }
  setView(view: TreeView<Dictionary>) {
    this.view = view;
  }
  refresh(): void {
    this._onDidChangeTreeData.fire();
  }
  revealItem(name: string) {
    const item = this.data.find((i) => i.label === name);
    if (item && this.view) {
      const dictionaries = this.getDictionaryInfos();
      const selectedDic = dictionaries.find((dic) => dic.name === item.label);
      const dic = new Dictionary(
        item.label,
        selectedDic?.disable,
        selectedDic?.work_dir,
      );
      this.view.reveal(dic, { select: true, focus: true });
    }
  }
  on_item_clicked(item: Dictionary) {
    if (item?.label === undefined || "") {
      return;
    }
    const dictionaries = this.getDictionaryInfos();
    if (dictionaries && dictionaries.length > 0) {
      return dictionaries.find((dic) => dic.name === item.label)?.link;
    }
    return undefined;
  }
  async on_delete_item(item: TreeItem) {
    if (item.label === undefined || "") {
      return;
    }
    // const header = `Delete the dictionary ${item.label}?`;
    // const options: MessageOptions = {
    //   detail: "Are you sure you want to delete?",
    //   modal: true,
    // };
    //.showInformationMessage(header, options, ...["Ok"])
    const yesLabel = vscode.l10n.t("Yes");
    const confirm = await window.showErrorMessage(
      vscode.l10n.t("Are you sure you want to hide {0}?", String(item.label)),
      yesLabel,
      vscode.l10n.t("No"),
    );
    if (confirm === yesLabel) {
      const dictionaries = getAllGlobalState(this.context)[
        "f4data.list"
      ] as listDico;

      //const config = workspace.getConfiguration("f4data");
      //const dictionaries = config.get("list") as listDico;
      const dictTokeep = dictionaries.filter(
        (dict) => dict.name !== item.label,
      );
      // await config.update(
      //   "list",
      //   dictTokeep,
      //   vscode.ConfigurationTarget.Global
      // );
      const globalStateUpdate = updateGlobalState(this.context);
      await globalStateUpdate("f4data.list", dictTokeep);
      void syncSharedFile(dictTokeep);
    }
  }
  async on_rename_item(item: Dictionary) {
    if (item.label === undefined || "") {
      return;
    }
    const input = window.createInputBox();
    input.placeholder = vscode.l10n.t("Modify the name");
    input.prompt = vscode.l10n.t("Modify the name");
    input.value = item.label as string;

    input.show();

    try {
      await new Promise<string | undefined>((resolve) => {
        input.onDidChangeValue(async (text) => {
          const validationMessage = await validateNameIsUnique(this.context)(
            text,
          );
          if (validationMessage !== undefined) {
            input.validationMessage = validationMessage;
          }
        });
        input.onDidAccept(async () => {
          const value = input.value;
          input.enabled = false;
          input.busy = true;
          const validationMessage = await validateNameIsUnique(this.context)(
            value,
          );
          if (validationMessage !== undefined) {
            resolve(undefined);
            input.validationMessage = validationMessage;
            await new Promise((resolve) => setTimeout(resolve, 1000));
            //input.hide();
          } else {
            const dictionaries = getAllGlobalState(this.context)[
              "f4data.list"
            ] as listDico;
            //const config = workspace.getConfiguration("f4data");
            //const dictionaries = config.get("list") as listDico;
            const dictUpdated = dictionaries.map((dic) =>
              dic.name === item.label ? { ...dic, name: value } : dic,
            );
            // await config.update(
            //   "list",
            //   dictUpdated,
            //   vscode.ConfigurationTarget.Global
            // );
            const globalStateUpdate = updateGlobalState(this.context);
            await globalStateUpdate("f4data.list", dictUpdated);
            void syncSharedFile(dictUpdated);
            resolve(value);
            input.hide();
          }
          input.enabled = true;
          input.busy = false;
        });
        input.onDidHide(() => {
          resolve(undefined);
          input.dispose();
        });
      });
    } catch (error) {}
  }
  async on_open_work_dir(item: Dictionary) {
    if (item.label === undefined || "") {
      window.showErrorMessage(vscode.l10n.t("Error: open work directory not defined"));
    }
    const dictionaries = getAllGlobalState(this.context)[
      "f4data.list"
    ] as listDico;
    //const config = workspace.getConfiguration("f4data");
    //const dictionaries = config.get("list") as listDico;
    const selected_config = dictionaries.find(
      (dict) => dict.name === item.label,
    );
    if (selected_config?.work_dir) {
      const uri = Uri.file(selected_config.work_dir);
      await env.openExternal(uri);
    } else {
      await window.showErrorMessage(
        vscode.l10n.t("Please add a working directory to open it."),
      );
    }
  }
  async on_update_work_dir(item: Dictionary) {
    if (item.label === undefined || "") {
      return;
    }
    const dictionaries = getAllGlobalState(this.context)[
      "f4data.list"
    ] as listDico;
    //const config = workspace.getConfiguration("f4data");
    //const dictionaries = config.get("list") as listDico;
    const selected_config = dictionaries.find(
      (dict) => dict.name === item.label,
    );
    if (selected_config) {
      const input = window.createInputBox();
      input.placeholder = vscode.l10n.t("Put/your/directory");
      input.prompt = vscode.l10n.t("Update your working directory");
      input.value = selected_config.work_dir || "";

      input.show();

      try {
        await new Promise<string | undefined>((resolve) => {
          input.onDidChangeValue(async (text) => {
            const dirExist = await directoryExists(text);
            if (!dirExist) {
              input.validationMessage = vscode.l10n.t("The directory does not exist");
            } else {
              input.validationMessage = "";
            }
          });
          input.onDidAccept(async () => {
            const value = input.value;
            input.enabled = false;
            input.busy = true;
            const dirExist = await directoryExists(value);
            if (!dirExist) {
              resolve(undefined);
              input.validationMessage = vscode.l10n.t("The directory does not exist");
              await new Promise((resolve) => setTimeout(resolve, 1000));
              //input.hide();
            } else {
              const dictUpdated = dictionaries.map((dic) =>
                dic.name === item.label ? { ...dic, work_dir: value } : dic,
              );
              // await config.update(
              //   "list",
              //   dictUpdated,
              //   vscode.ConfigurationTarget.Global
              // );
              const globalStateUpdate = updateGlobalState(this.context);
              await globalStateUpdate("f4data.list", dictUpdated);
              void syncSharedFile(dictUpdated);
              resolve(value);
              input.hide();
            }
            input.enabled = true;
            input.busy = false;
          });
          input.onDidHide(() => {
            resolve(undefined);
            input.dispose();
          });
        });
      } catch (error) {
        window.showErrorMessage(vscode.l10n.t("Error: update work directory"));
      }
    }
  }
}
