import * as vscode from "vscode";

// Badge-only decoration for variables that have documentation
// (Variables/<TABLE>/<NAME>.md) — additive, doesn't touch the variable's
// own icon, which already carries two meanings (shape = has enum mapping,
// color = primary key). Same FileDecorationProvider mechanism already used
// for dictionaries (dictionaryPrivDec.ts), but stateless: the "has docs"
// result is already computed once in dicTabVarProvider.ts and baked
// straight into the item's resourceUri query string, so there's nothing to
// look up here — a tree refresh naturally produces a new resourceUri and
// VS Code re-requests the decoration for it.
export class VariableDocDec implements vscode.FileDecorationProvider {
  private _onDidChangeFileDecorations = new vscode.EventEmitter<
    vscode.Uri | vscode.Uri[]
  >();
  readonly onDidChangeFileDecorations = this._onDidChangeFileDecorations.event;

  provideFileDecoration(
    uri: vscode.Uri
  ): vscode.ProviderResult<vscode.FileDecoration> {
    if (uri.scheme !== "f4data-variable") {
      return;
    }
    if (!uri.query.includes("docs=1")) {
      return;
    }
    return {
      color: new vscode.ThemeColor("charts.green"),
    };
  }
}
