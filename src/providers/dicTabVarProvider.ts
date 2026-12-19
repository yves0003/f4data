import {
  Event,
  EventEmitter,
  ThemeIcon,
  ThemeColor,
  TreeDataProvider,
  TreeItem,
  TreeItemCollapsibleState,
  TreeView,
  Uri,
} from "vscode";
import fs from "fs";
import path from "path";

// A variable name containing a space (e.g. 'test id') must be quoted in the
// .rd syntax, and that raw quoting is kept all the way through to here
// (it's needed elsewhere — matching against enum names, SAS code generation,
// etc.) — but showing it in the sidebar with its quotes is just noise for a
// human reading the tree, and would be an odd/invalid filename on some
// platforms (a bare `"` isn't legal in a Windows filename). Strip one layer
// of surrounding quotes for display and for the doc filename; `valName`
// itself (used by copy/matching) is left untouched.
// One readdir for the whole table instead of one existsSync per variable —
// matters on tables with hundreds/thousands of variables, where N blocking
// stat() calls per tree rebuild were the actual bottleneck.
function listDocFilesSync(docDir: string): Set<string> {
  if (!docDir) {
    return new Set();
  }
  try {
    return new Set(fs.readdirSync(docDir));
  } catch {
    return new Set();
  }
}

export function displayName(name: string): string {
  if (
    (name.startsWith("'") && name.endsWith("'") && name.length >= 2) ||
    (name.startsWith('"') && name.endsWith('"') && name.length >= 2)
  ) {
    return name.slice(1, -1);
  }
  return name;
}

class Variables extends TreeItem {
  docLink: string = "";
  constructor(
    public readonly linkDir: string,
    public readonly valName: string,
    public readonly collapsibleState: TreeItemCollapsibleState,
    public readonly isChild: boolean,
    public readonly desc?: string,
    public readonly type?: string,
    public readonly cle?: boolean,
    public readonly hasMapping?: boolean,
    public readonly tableName?: string,
    docFiles?: Set<string>
  ) {
    super(valName, collapsibleState);

    const hasTypeLabel = type ? ` (${type})` : "";

    if (isChild) {
      this.tooltip = "";
      this.iconPath = undefined;
      this.command = undefined;
      this.description = "";
      return;
    }

    // Set common label
    this.label = `${displayName(valName)}${hasTypeLabel}`;
    this.tooltip = desc;
    this.description = desc;

    // Doc convention mirrors Table's own (dicTabProvider.ts): one level
    // deeper, under a per-table folder, since variable names repeat across
    // tables (e.g. "titre", "list_users" each show up in several tables
    // with different meanings) — a flat Variables/<NAME>.md would collide.
    let hasDocs = false;
    if (linkDir && tableName) {
      const docFileName = `${displayName(valName).toUpperCase()}.md`;
      this.docLink = path.join(
        linkDir,
        "Variables",
        tableName.toUpperCase(),
        docFileName
      );
      hasDocs = docFiles?.has(docFileName) ?? false;
      // Decoration badge (variableDocDec.ts) reads this straight off the
      // URI query — a tree refresh builds a fresh Variables instance (and
      // so a fresh resourceUri) whenever hasDocs changes, no separate
      // lookup/refresh plumbing needed.
      this.resourceUri = Uri.parse(
        `f4data-variable:/${encodeURIComponent(tableName)}/${encodeURIComponent(valName)}${hasDocs ? "?docs=1" : ""}`
      );
    }

    // Combined into one contextValue so the two independent menu actions
    // (display the enum mapping, open/create the variable's doc) can each
    // match their own slice via a regex `when` clause — same composite
    // pattern already used for Dictionary's contextValue.
    this.contextValue = [
      hasMapping ? "map" : "nomap",
      hasDocs ? "docs" : "nodocs",
    ].join(":");

    // Set default icon
    const baseIcon = hasMapping ? "info" : "circle-large-outline";
    const color = cle ? new ThemeColor("charts.blue") : undefined;
    this.iconPath = new ThemeIcon(baseIcon, color);

    // Clicking the row opens whichever thing the icon already hints at —
    // the mapping panel for a mapped variable, the variable's doc otherwise.
    this.command = hasMapping
      ? { title: "", command: "f4data.displayMap", arguments: [this] }
      : { title: "", command: "f4data.clickOnVar", arguments: [this] };
  }
}

export class DicTabVarProvider implements TreeDataProvider<Variables> {
  private data: list_vars_tabs[] = [];
  private linkDir: string = "";
  private tableName: string = "";
  private view?: TreeView<Variables>;
  private _onDidChangeTreeData: EventEmitter<
    Variables | undefined | null | void
  > = new EventEmitter<Variables | undefined | null | void>();
  readonly onDidChangeTreeData: Event<Variables | undefined | null | void> =
    this._onDidChangeTreeData.event;
  constructor() {}
  setView(view: TreeView<Variables>) {
    this.view = view;
  }
  setLink(link: string, tableName: string) {
    this.linkDir = link;
    this.tableName = tableName;
  }
  setData(data: list_vars_tabs[]) {
    this.data = data;
    this._onDidChangeTreeData.fire();
  }
  refresh(): void {
    this._onDidChangeTreeData.fire();
  }
  revealItem(name: string): boolean {
    const val = this.data.find((v) => v.name === name);
    if (!val || !this.view) {
      return false;
    }
    const docDir = this.linkDir && this.tableName
      ? path.join(this.linkDir, "Variables", this.tableName.toUpperCase())
      : "";
    const variable = new Variables(
      this.linkDir,
      val.name,
      TreeItemCollapsibleState.None,
      false,
      val.desc,
      val.type,
      val.cle,
      val.hasMapping,
      this.tableName,
      listDocFilesSync(docDir)
    );
    this.view.reveal(variable, { select: true, focus: true });
    return true;
  }
  getTreeItem(element: Variables): Variables {
    return element;
  }
  getChildren(element?: Variables): Thenable<Variables[]> {
    if (element) {
      //return Promise.resolve([element]);
      const description = new Variables(
        this.linkDir,
        //element.desc || "",
        "Display mapping",
        TreeItemCollapsibleState.None,
        true
      );
      return Promise.resolve([description]);
    } else {
      const docDir = this.linkDir && this.tableName
        ? path.join(this.linkDir, "Variables", this.tableName.toUpperCase())
        : "";
      const docFiles = listDocFilesSync(docDir);
      return Promise.resolve(
        this.data.map((val) => {
          // const collapsibleState = val.hasMapping
          //   ? TreeItemCollapsibleState.Collapsed
          //   : TreeItemCollapsibleState.None;
          const collapsibleState = TreeItemCollapsibleState.None;
          const variables = new Variables(
            this.linkDir,
            val.name,
            collapsibleState,
            false,
            val.desc,
            val.type,
            val.cle,
            val.hasMapping,
            this.tableName,
            docFiles
          );
          return variables;
        })
      );
    }
  }
}
