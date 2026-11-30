import * as vscode from "vscode";
import * as fs from "fs";
import { getAllGlobalState } from "../helpers/getAllGlobalKeys";

type Snippet = {
  [x: string]: {
    prefix: string;
    body: string[];
    description: string;
  };
};

function loadSnippets(language: string, snippetPath: string | undefined): Snippet {
  try {
    if (snippetPath && fs.existsSync(snippetPath)) {
      const content = fs.readFileSync(snippetPath, "utf8");
      return JSON.parse(content);
    }
    vscode.window.showErrorMessage(
      !snippetPath
        ? vscode.l10n.t("No snippet path configured for language '{0}'", language)
        : vscode.l10n.t(
            "Snippet file not found for language '{0}': {1}",
            language,
            snippetPath,
          ),
    );
  } catch (error) {
    vscode.window.showErrorMessage(
      vscode.l10n.t("Failed to load snippets for language '{0}': {1}", language, String(error)),
    );
    console.error(error);
  }
  return {};
}

export const completionItemProvider = (context: vscode.ExtensionContext) => {
  const configuredSnippets = vscode.workspace
    .getConfiguration("f4data")
    .get<Record<string, string>>("snippets", {});
  const autoDetectedSnippets =
    (getAllGlobalState(context)["f4data.snippets"] as Record<string, string>) || {};

  const languages = new Set([
    ...Object.keys(configuredSnippets),
    ...Object.keys(autoDetectedSnippets),
  ]);

  const disposables = Array.from(languages).map((language) => {
    const snippetPath = configuredSnippets[language] || autoDetectedSnippets[language];
    const snippets = loadSnippets(language, snippetPath);

    return vscode.languages.registerCompletionItemProvider(language, {
      provideCompletionItems() {
        const items: vscode.CompletionItem[] = [];
        if (Object.keys(snippets).length !== 0) {
          for (const [label, snippet] of Object.entries(snippets)) {
            const item = new vscode.CompletionItem(
              snippet.prefix,
              vscode.CompletionItemKind.Snippet,
            );
            const body = Array.isArray(snippet.body)
              ? snippet.body.join("\n")
              : snippet.body;

            item.insertText = new vscode.SnippetString(body);
            item.detail = label;
            item.documentation = snippet.description || "";

            items.push(item);
          }
          return items;
        }
      },
    });
  });

  return vscode.Disposable.from(...disposables);
};
