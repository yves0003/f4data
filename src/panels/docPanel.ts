import {
  commands,
  Disposable,
  env,
  l10n,
  Uri,
  Webview,
  WebviewPanel,
  window,
  workspace,
  ViewColumn,
} from "vscode";
import { existsSync, readFileSync } from "fs";
import path from "path";
import { getNonce } from "../utilities/getNonce";
import { applyCustomRenderers } from "../markdown";
import { ICONS } from "../markdown/icons";

const MarkdownIt = require("markdown-it");
const GithubSlugger = require("github-slugger").default;
// KaTeX ships its fonts as separate files referenced by url() in its CSS —
// too heavy to inline like the highlight.js theme, so this directory is
// exposed to the webview as a localResourceRoot and linked instead.
const KATEX_DIST_DIR = path.join(
  path.dirname(require.resolve("katex/package.json")),
  "dist",
);

// DocPanelDiag renders table/variable doc files itself instead of going
// through `markdown.showPreview` — VS Code's native Markdown preview never
// trusts command: links (confirmed: even a link to a built-in VS Code
// command is inert there), so cross-referencing the sidebar from a doc
// (f4data.revealInSidebar) is only possible from a webview we control.
export class DocPanelDiag {
  // Keyed by resolved doc path: each distinct doc gets its own tab, re-
  // clicking the same doc reveals its existing tab instead of duplicating.
  private static readonly panels = new Map<string, DocPanelDiag>();
  private readonly _docKey: string;
  private readonly _panel: WebviewPanel;
  private _disposables: Disposable[] = [];
  private _saveListener?: Disposable;
  private _currentDictionary?: string;
  // Reset before each render — otherwise heading slugs would keep
  // incrementing (introduction, introduction-1, ...) across unrelated docs
  // instead of restarting per document like VS Code's own preview does.
  private static readonly _slugger = new GithubSlugger();
  private static readonly _md = applyCustomRenderers(
    (() => {
      const md = new MarkdownIt({ html: true, linkify: true })
        .use(require("markdown-it-collapsible"))
        .use(require("markdown-it-highlightjs"))
        .use(require("markdown-it-task-lists"))
        .use(require("markdown-it-footnote"))
        .use(require("markdown-it-anchor"), {
          slugify: (s: string) => DocPanelDiag._slugger.slug(s),
        })
        .use(require("markdown-it-front-matter"), () => {
          /* front matter is parsed only to be stripped from the rendered output */
        })
        .use(require("markdown-it-emoji").full)
        .use(require("@vscode/markdown-it-katex").default);
      // Bare "word.tld"-looking text (e.g. "lecture.md" — .md is a real
      // ccTLD, Moldova's) would otherwise get auto-linked to
      // http://lecture.md by linkify-it's fuzzy-match heuristic. Disabling
      // it only drops that guesswork; explicit http(s):// URLs in prose
      // still auto-link fine, and explicit [text](path) links are
      // untouched either way.
      md.linkify.set({ fuzzyLink: false });
      return md;
    })(),
  );

  private constructor(panel: WebviewPanel, docKey: string) {
    this._panel = panel;
    this._docKey = docKey;
    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);
    this._setWebviewMessageListener(this._panel.webview);
  }

  // A doc can redirect to another one via front matter:
  //   ---
  //   f4data-doc-ref: ../../Tables/USER_ADMIN.md
  //   ---
  // (path relative to the file carrying the marker) — so several
  // variables/tables documented by the same text converge on a single tab
  // instead of each duplicating it. Resolved before the tab-identity key is
  // computed, so the panel ends up keyed by the target, not the pointer.
  private static readonly FRONT_MATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
  private static readonly DOC_REF_RE = /^f4data-doc-ref:\s*(.+?)\s*$/m;

  private static resolveDocRedirect(docPath: string): string {
    const visited = new Set<string>();
    let current = path.resolve(docPath);
    while (!visited.has(current)) {
      visited.add(current);
      let raw: string;
      try {
        raw = readFileSync(current, "utf-8");
      } catch {
        return current;
      }
      const fmMatch = DocPanelDiag.FRONT_MATTER_RE.exec(raw);
      const refMatch = fmMatch && DocPanelDiag.DOC_REF_RE.exec(fmMatch[1]);
      if (!refMatch) {
        return current;
      }
      const ref = refMatch[1].trim().replace(/^["']|["']$/g, "");
      current = path.resolve(path.dirname(current), ref);
    }
    // A redirect cycle — fall back to whichever file closed the loop rather
    // than recursing forever.
    return current;
  }

  public static render(
    docPath: string,
    dictionaryName: string,
    extensionUri: Uri,
  ) {
    const key = DocPanelDiag.resolveDocRedirect(docPath);
    if (!existsSync(key)) {
      // Surfaced as a toast, not just the in-panel fallback text, since a
      // broken f4data-doc-ref (target moved/deleted) is otherwise easy to
      // miss — the panel still opens below, showing the same "no markdown
      // file" placeholder as a doc that was simply never created.
      window.showWarningMessage(l10n.t("Document not found"));
    }
    const existing = DocPanelDiag.panels.get(key);
    if (existing) {
      // No explicit column here: reveal() would otherwise move the panel
      // relative to whatever editor is currently active (which may be the
      // panel itself), instead of just bringing it back to its own spot.
      existing._panel.reveal();
      existing._update(key, dictionaryName);
      return;
    }
    const panel = window.createWebviewPanel(
      "f4dataDoc",
      path.basename(key),
      ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        // The doc's own folder is granted too, so local images referenced
        // relative to the .md file (e.g. ![schema](./schema.png)) can be
        // served — see _renderDoc's f4dataResolveImageSrc.
        localResourceRoots: [
          Uri.file(KATEX_DIST_DIR),
          Uri.file(path.dirname(key)),
        ],
      },
    );
    panel.iconPath = Uri.joinPath(
      extensionUri,
      "resources",
      "icon",
      "logo_128x128.png",
    );
    const docPanel = new DocPanelDiag(panel, key);
    DocPanelDiag.panels.set(key, docPanel);
    docPanel._update(key, dictionaryName);
  }

  private _update(docPath: string, dictionaryName: string) {
    this._currentDictionary = dictionaryName;
    this._panel.title = path.basename(docPath);
    this._panel.webview.html = this._getHtml(
      this._renderDoc(docPath, dictionaryName),
    );
    this._watchForChanges(docPath);
  }

  private _renderDoc(docPath: string, dictionaryName: string): string {
    try {
      const raw = readFileSync(docPath, "utf-8");
      DocPanelDiag._slugger.reset();
      const docDir = path.dirname(docPath);
      return DocPanelDiag._md.render(raw, {
        f4dataDictionary: dictionaryName,
        f4dataResolveImageSrc: (src: string) => {
          // http(s)/data: URLs already work once img-src allows them —
          // only local disk paths need rewriting to a webview-safe URI.
          if (/^(https?:|data:|vscode-webview-resource:)/i.test(src)) {
            return undefined;
          }
          const resolved = path.resolve(docDir, src);
          return this._panel.webview.asWebviewUri(Uri.file(resolved)).toString();
        },
      });
    } catch {
      return `<p>${l10n.t("No markdown file associated with this item.")}</p>`;
    }
  }

  // Re-renders and pushes the fresh HTML into the already-loaded webview
  // (instead of resetting .webview.html) so the reader's scroll position
  // isn't lost on every save.
  private _watchForChanges(docPath: string) {
    this._saveListener?.dispose();
    this._saveListener = workspace.onDidSaveTextDocument((doc) => {
      if (path.resolve(doc.uri.fsPath) === path.resolve(docPath)) {
        this._panel.webview.postMessage({
          type: "refresh",
          html: this._renderDoc(docPath, this._currentDictionary || ""),
        });
      }
    });
  }

  private _getHtml(bodyHtml: string): string {
    const nonce = getNonce();
    const webview = this._panel.webview;
    const katexCssUri = webview.asWebviewUri(
      Uri.file(path.join(KATEX_DIST_DIR, "katex.min.css")),
    );
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}' ${webview.cspSource}; font-src ${webview.cspSource}; img-src ${webview.cspSource} https: data:; script-src 'nonce-${nonce}';" />
  <link rel="stylesheet" href="${katexCssUri}" />
  <style nonce="${nonce}">
    body {
      font-family: var(--vscode-font-family);
      color: var(--vscode-editor-foreground);
      background: var(--vscode-editor-background);
      padding: 1rem 1.5rem;
      line-height: 1.5;
    }
    a { color: var(--vscode-textLink-foreground); }
    hr { border: none; border-top: 1px solid var(--vscode-panel-border); margin: 1.5rem 0; }
    .footnotes { font-size: 0.9em; color: var(--vscode-descriptionForeground); }
    blockquote {
      background: transparent;
      margin: 0.75rem 0;
      padding: 0.1rem 1rem;
      border-left: 3px solid var(--vscode-textBlockQuote-border, var(--vscode-panel-border));
      color: var(--vscode-textBlockQuote-foreground, var(--vscode-descriptionForeground));
    }
    blockquote > :first-child { margin-top: 0; }
    blockquote > :last-child { margin-bottom: 0; }
    table { border-collapse: collapse; margin: 0.75rem 0; }
    th, td {
      padding: 6px 10px;
      text-align: left;
      border: 1px solid var(--vscode-panel-border);
    }
    th { background: var(--vscode-editorWidget-background); font-weight: 600; }
    pre {
      background: var(--vscode-textCodeBlock-background);
      margin: 0;
      padding: 0.75rem;
      overflow-x: auto;
      border-radius: 4px;
    }
    code { font-family: var(--vscode-editor-font-family); }
    code.hljs, code.hljs span { background: transparent; }

    /* highlight.js theme (adapted from "vs"/"vs2015"), scoped to the
       body.vscode-* class VS Code sets on the webview itself — it switches
       live whenever the user changes their color theme, no JS needed.
       Background is left to our own "pre" rule (vscode-textCodeBlock-
       background) so code blocks still match the active theme exactly, not
       just an approximation of light vs dark. */
    body.vscode-light .hljs,
    body.vscode-high-contrast-light .hljs { color: #000000; }
    body.vscode-light .hljs-comment, body.vscode-light .hljs-quote, body.vscode-light .hljs-variable,
    body.vscode-high-contrast-light .hljs-comment, body.vscode-high-contrast-light .hljs-quote, body.vscode-high-contrast-light .hljs-variable { color: #008000; }
    body.vscode-light .hljs-keyword, body.vscode-light .hljs-selector-tag, body.vscode-light .hljs-built_in, body.vscode-light .hljs-name, body.vscode-light .hljs-tag,
    body.vscode-high-contrast-light .hljs-keyword, body.vscode-high-contrast-light .hljs-selector-tag, body.vscode-high-contrast-light .hljs-built_in, body.vscode-high-contrast-light .hljs-name, body.vscode-high-contrast-light .hljs-tag { color: #0000ff; }
    body.vscode-light .hljs-string, body.vscode-light .hljs-title, body.vscode-light .hljs-section, body.vscode-light .hljs-attribute, body.vscode-light .hljs-literal, body.vscode-light .hljs-template-tag, body.vscode-light .hljs-template-variable, body.vscode-light .hljs-type, body.vscode-light .hljs-addition,
    body.vscode-high-contrast-light .hljs-string, body.vscode-high-contrast-light .hljs-title, body.vscode-high-contrast-light .hljs-section, body.vscode-high-contrast-light .hljs-attribute, body.vscode-high-contrast-light .hljs-literal, body.vscode-high-contrast-light .hljs-template-tag, body.vscode-high-contrast-light .hljs-template-variable, body.vscode-high-contrast-light .hljs-type, body.vscode-high-contrast-light .hljs-addition { color: #a31515; }
    body.vscode-light .hljs-deletion, body.vscode-light .hljs-selector-attr, body.vscode-light .hljs-selector-pseudo, body.vscode-light .hljs-meta,
    body.vscode-high-contrast-light .hljs-deletion, body.vscode-high-contrast-light .hljs-selector-attr, body.vscode-high-contrast-light .hljs-selector-pseudo, body.vscode-high-contrast-light .hljs-meta { color: #2b91af; }
    body.vscode-light .hljs-doctag, body.vscode-high-contrast-light .hljs-doctag { color: #808080; }
    body.vscode-light .hljs-attr, body.vscode-high-contrast-light .hljs-attr { color: #ff0000; }
    body.vscode-light .hljs-symbol, body.vscode-light .hljs-bullet, body.vscode-light .hljs-link,
    body.vscode-high-contrast-light .hljs-symbol, body.vscode-high-contrast-light .hljs-bullet, body.vscode-high-contrast-light .hljs-link { color: #00b0e8; }
    body.vscode-light .hljs-emphasis, body.vscode-high-contrast-light .hljs-emphasis { font-style: italic; }
    body.vscode-light .hljs-strong, body.vscode-high-contrast-light .hljs-strong { font-weight: bold; }

    body.vscode-dark .hljs,
    body.vscode-high-contrast .hljs { color: #dcdcdc; }
    body.vscode-dark .hljs-keyword, body.vscode-dark .hljs-literal, body.vscode-dark .hljs-symbol, body.vscode-dark .hljs-name,
    body.vscode-high-contrast .hljs-keyword, body.vscode-high-contrast .hljs-literal, body.vscode-high-contrast .hljs-symbol, body.vscode-high-contrast .hljs-name { color: #569cd6; }
    body.vscode-dark .hljs-link, body.vscode-high-contrast .hljs-link { color: #569cd6; text-decoration: underline; }
    body.vscode-dark .hljs-built_in, body.vscode-dark .hljs-type,
    body.vscode-high-contrast .hljs-built_in, body.vscode-high-contrast .hljs-type { color: #4ec9b0; }
    body.vscode-dark .hljs-number, body.vscode-dark .hljs-class,
    body.vscode-high-contrast .hljs-number, body.vscode-high-contrast .hljs-class { color: #b8d7a3; }
    body.vscode-dark .hljs-string, body.vscode-dark .hljs-meta .hljs-string,
    body.vscode-high-contrast .hljs-string, body.vscode-high-contrast .hljs-meta .hljs-string { color: #d69d85; }
    body.vscode-dark .hljs-regexp, body.vscode-dark .hljs-template-tag,
    body.vscode-high-contrast .hljs-regexp, body.vscode-high-contrast .hljs-template-tag { color: #9a5334; }
    body.vscode-dark .hljs-subst, body.vscode-dark .hljs-function, body.vscode-dark .hljs-title, body.vscode-dark .hljs-params, body.vscode-dark .hljs-formula,
    body.vscode-high-contrast .hljs-subst, body.vscode-high-contrast .hljs-function, body.vscode-high-contrast .hljs-title, body.vscode-high-contrast .hljs-params, body.vscode-high-contrast .hljs-formula { color: #dcdcdc; }
    body.vscode-dark .hljs-comment, body.vscode-dark .hljs-quote,
    body.vscode-high-contrast .hljs-comment, body.vscode-high-contrast .hljs-quote { color: #57a64a; font-style: italic; }
    body.vscode-dark .hljs-doctag, body.vscode-high-contrast .hljs-doctag { color: #608b4e; }
    body.vscode-dark .hljs-meta, body.vscode-dark .hljs-meta .hljs-keyword, body.vscode-dark .hljs-tag,
    body.vscode-high-contrast .hljs-meta, body.vscode-high-contrast .hljs-meta .hljs-keyword, body.vscode-high-contrast .hljs-tag { color: #9b9b9b; }
    body.vscode-dark .hljs-variable, body.vscode-dark .hljs-template-variable,
    body.vscode-high-contrast .hljs-variable, body.vscode-high-contrast .hljs-template-variable { color: #bd63c5; }
    body.vscode-dark .hljs-attr, body.vscode-dark .hljs-attribute,
    body.vscode-high-contrast .hljs-attr, body.vscode-high-contrast .hljs-attribute { color: #9cdcfe; }
    body.vscode-dark .hljs-section, body.vscode-high-contrast .hljs-section { color: gold; }
    body.vscode-dark .hljs-emphasis, body.vscode-high-contrast .hljs-emphasis { font-style: italic; }
    body.vscode-dark .hljs-strong, body.vscode-high-contrast .hljs-strong { font-weight: bold; }
    body.vscode-dark .hljs-bullet, body.vscode-dark .hljs-selector-tag, body.vscode-dark .hljs-selector-id, body.vscode-dark .hljs-selector-class, body.vscode-dark .hljs-selector-attr, body.vscode-dark .hljs-selector-pseudo,
    body.vscode-high-contrast .hljs-bullet, body.vscode-high-contrast .hljs-selector-tag, body.vscode-high-contrast .hljs-selector-id, body.vscode-high-contrast .hljs-selector-class, body.vscode-high-contrast .hljs-selector-attr, body.vscode-high-contrast .hljs-selector-pseudo { color: #d7ba7d; }

    .task-list-item { list-style-type: none; }
    .task-list-item-checkbox {
      margin: 0 0.35em 0.25em -1.6em;
      vertical-align: middle;
    }
    .f4-code-block { position: relative; margin: 0.75rem 0; }
    .f4-copy-btn {
      position: absolute;
      top: 6px;
      right: 6px;
      display: flex;
      align-items: center;
      gap: 4px;
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
      border: none;
      border-radius: 3px;
      font-size: 11px;
      padding: 4px 6px;
      cursor: pointer;
    }
    .f4-copy-btn:hover { background: var(--vscode-button-secondaryHoverBackground); }
    .f4-copy-btn[data-state="loading"] { cursor: default; }
    .f4-copy-btn .f4-icon { display: flex; line-height: 0; }
    .f4-copy-btn .f4-icon svg { display: block; width: 14px; height: 14px; }
    .f4-copy-btn[data-state="loading"] .f4-icon svg {
      animation: f4-spin 0.6s linear infinite;
    }
    .f4-copy-btn[data-state="success"] .f4-icon { color: #4caf50; }
    .f4-copy-btn[data-state="error"] .f4-icon { color: #f14c4c; }
    .f4-copy-btn .f4-copy-label {
      max-width: 0;
      overflow: hidden;
      white-space: nowrap;
      opacity: 0;
      transition: max-width 0.15s ease, opacity 0.15s ease;
    }
    .f4-copy-btn:hover .f4-copy-label {
      max-width: 80px;
      opacity: 1;
    }
    @keyframes f4-spin {
      to { transform: rotate(360deg); }
    }
  </style>
</head>
<body>
  <div id="f4-content">${bodyHtml}</div>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const F4_ICONS = ${JSON.stringify(ICONS)};
    const F4_COPY_LABELS = { idle: "Copier", loading: "Copie...", success: "Copié", error: "Échec" };
    const F4_COPY_ICON_FOR_STATE = { idle: "copy", loading: "sync", success: "checkAll", error: "close" };
    const f4PendingCopies = new Map();
    let f4CopyReqId = 0;

    function f4SetCopyState(btn, state) {
      btn.dataset.state = state;
      const icon = btn.querySelector(".f4-icon");
      const label = btn.querySelector(".f4-copy-label");
      if (icon) icon.innerHTML = F4_ICONS[F4_COPY_ICON_FOR_STATE[state]];
      if (label) label.textContent = F4_COPY_LABELS[state];
    }

    window.addEventListener("message", (event) => {
      if (event.data?.type === "refresh") {
        document.getElementById("f4-content").innerHTML = event.data.html;
        return;
      }
      if (event.data?.type === "copyResult") {
        const pending = f4PendingCopies.get(event.data.id);
        if (!pending) return;
        f4PendingCopies.delete(event.data.id);
        const remaining = Math.max(0, 500 - (Date.now() - pending.start));
        setTimeout(() => {
          f4SetCopyState(pending.btn, event.data.success ? "success" : "error");
          setTimeout(() => f4SetCopyState(pending.btn, "idle"), 1500);
        }, remaining);
      }
    });
    document.addEventListener("click", (event) => {
      const commandLink = event.target.closest("a[href^='command:']");
      if (commandLink) {
        event.preventDefault();
        const href = commandLink.getAttribute("href").slice("command:".length);
        const qIndex = href.indexOf("?");
        const command = qIndex === -1 ? href : href.slice(0, qIndex);
        const args = qIndex === -1 ? [] : JSON.parse(decodeURIComponent(href.slice(qIndex + 1)));
        vscode.postMessage({ type: "command", command, args });
        return;
      }
      const copyBtn = event.target.closest(".f4-copy-btn");
      if (copyBtn) {
        if (copyBtn.dataset.state === "loading") return;
        const code = copyBtn.parentElement.querySelector("code");
        const id = String(++f4CopyReqId);
        f4PendingCopies.set(id, { btn: copyBtn, start: Date.now() });
        f4SetCopyState(copyBtn, "loading");
        vscode.postMessage({ type: "copy", text: code ? code.innerText : "", id });
        return;
      }
      // Any other link whose target isn't a URL or an in-page anchor is
      // treated as a filesystem path to reveal — e.g. [Doc](Documents) or
      // [Doc](/absolute/path) — so [[...]] can stay reserved for
      // dictionary/table/variable references without any keyword collision.
      const otherLink = event.target.closest("a[href]");
      if (otherLink) {
        const href = otherLink.getAttribute("href");
        if (!/^(https?:|mailto:|#)/i.test(href)) {
          event.preventDefault();
          // markdown-it percent-encodes link destinations (e.g. a Windows
          // path's backslashes become %5C), so decode before treating this
          // as a literal filesystem path — otherwise it never resolves.
          let decodedHref = href;
          try {
            decodedHref = decodeURIComponent(href);
          } catch {
            // A literal "%" not followed by two hex digits (e.g. "50% Done")
            // makes decodeURIComponent throw — fall back to the raw href.
          }
          vscode.postMessage({ type: "openFolder", path: decodedHref });
        }
      }
    });
  </script>
</body>
</html>`;
  }

  private _isAllowedCommand(command: string, args: unknown[]): boolean {
    if (command.startsWith("f4data.")) {
      return true;
    }
    // VS Code's own built-in namespaces, but only with no arguments — a
    // doc file could in principle be shared between people who don't
    // trust each other's content, so we don't want a command: link to be
    // able to pass arbitrary args into something like
    // workbench.action.terminal.sendSequence (keystroke injection).
    const VSCODE_BUILTIN_PREFIXES = [
      "workbench.",
      "editor.",
      "vscode.",
      "view.",
    ];
    return (
      args.length === 0 &&
      VSCODE_BUILTIN_PREFIXES.some((prefix) => command.startsWith(prefix))
    );
  }

  private _setWebviewMessageListener(webview: Webview) {
    webview.onDidReceiveMessage(
      (message: {
        type: string;
        command?: string;
        args?: unknown[];
        text?: string;
        id?: string;
        path?: string;
      }) => {
        if (
          message.type === "command" &&
          message.command &&
          this._isAllowedCommand(message.command, message.args || [])
        ) {
          commands.executeCommand(message.command, ...(message.args || []));
        } else if (message.type === "openFolder" && typeof message.path === "string") {
          commands.executeCommand("f4data.openFolder", message.path);
        } else if (message.type === "copy" && typeof message.text === "string") {
          Promise.resolve(env.clipboard.writeText(message.text))
            .then(() => webview.postMessage({ type: "copyResult", id: message.id, success: true }))
            .catch(() => webview.postMessage({ type: "copyResult", id: message.id, success: false }));
        }
      },
      null,
      this._disposables,
    );
  }

  public dispose() {
    DocPanelDiag.panels.delete(this._docKey);
    this._saveListener?.dispose();
    this._panel.dispose();
    while (this._disposables.length) {
      this._disposables.pop()?.dispose();
    }
  }
}
