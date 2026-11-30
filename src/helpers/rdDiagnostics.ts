import * as vscode from "vscode";
import { Parser } from "./Parser";

const RD_LANGUAGE_ID = "rd";
const DEBOUNCE_MS = 300;

export function registerRdDiagnostics(
  context: vscode.ExtensionContext
): vscode.DiagnosticCollection {
  const diagnostics = vscode.languages.createDiagnosticCollection("f4data");
  context.subscriptions.push(diagnostics);

  const timers = new Map<string, NodeJS.Timeout>();

  function updateNow(doc: vscode.TextDocument) {
    if (doc.languageId !== RD_LANGUAGE_ID) {
      return;
    }

    const { errors } = new Parser().parse(doc.getText());

    const items: vscode.Diagnostic[] = errors.map(({ message, line }) => {
      const safeLine = Math.max(0, Math.min(line, doc.lineCount - 1));
      const lineLength = doc.lineAt(safeLine).text.length;
      const range = new vscode.Range(safeLine, 0, safeLine, Math.max(lineLength, 1));
      const diagnostic = new vscode.Diagnostic(
        range,
        message,
        vscode.DiagnosticSeverity.Error
      );
      diagnostic.source = "f4data";
      return diagnostic;
    });

    diagnostics.set(doc.uri, items);
  }

  function updateDebounced(doc: vscode.TextDocument) {
    const key = doc.uri.toString();
    const existing = timers.get(key);
    if (existing) clearTimeout(existing);
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        updateNow(doc);
      }, DEBOUNCE_MS)
    );
  }

  // Diagnose whatever .rd files are already open when the extension activates.
  vscode.workspace.textDocuments.forEach(updateNow);

  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(updateNow),
    vscode.workspace.onDidChangeTextDocument((e) => updateDebounced(e.document)),
    vscode.workspace.onDidSaveTextDocument(updateNow),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      diagnostics.delete(doc.uri);
      const key = doc.uri.toString();
      const existing = timers.get(key);
      if (existing) {
        clearTimeout(existing);
        timers.delete(key);
      }
    })
  );

  return diagnostics;
}
