import * as vscode from "vscode";
import { writeFileSync } from "fs";
import path from "path";
import { buildWordDocument, type ExportLanguage } from "../markdown/toDocx";

export async function exportDocToWord(docPath: string, dictionaryName: string) {
  const defaultName = `${path.basename(docPath, path.extname(docPath))}.docx`;
  const target = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.file(path.join(path.dirname(docPath), defaultName)),
    filters: { Word: ["docx"] },
    saveLabel: vscode.l10n.t("Export"),
  });
  if (!target) {
    return;
  }

  const config = vscode.workspace.getConfiguration("f4data");
  const options = {
    includeCoverPage: config.get<boolean>("docx.includeCoverPage", true),
    includeTableOfContents: config.get<boolean>("docx.includeTableOfContents", true),
    includeListOfTables: config.get<boolean>("docx.includeListOfTables", true),
    includeListOfFigures: config.get<boolean>("docx.includeListOfFigures", true),
    exportLanguage: config.get<ExportLanguage>("docx.exportLanguage", "auto"),
    templatePath: config.get<string>("docx.templatePath", "").trim() || undefined,
  };

  let error: unknown;
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: vscode.l10n.t("Generating Word document"),
    },
    async () => {
      try {
        const buffer = await buildWordDocument(docPath, dictionaryName, options);
        writeFileSync(target.fsPath, buffer);
      } catch (e) {
        error = e;
      }
    },
  );

  if (error) {
    vscode.window.showErrorMessage(
      vscode.l10n.t("Word export failed: {0}", String(error instanceof Error ? error.message : error)),
    );
    return;
  }

  const openAction = vscode.l10n.t("Reveal in explorer");
  const choice = await vscode.window.showInformationMessage(
    vscode.l10n.t("{0} exported successfully ✔", path.basename(target.fsPath)),
    openAction,
  );
  if (choice === openAction) {
    vscode.commands.executeCommand("revealFileInOS", target);
  }
}
