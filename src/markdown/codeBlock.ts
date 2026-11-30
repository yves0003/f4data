import { ICONS } from "./icons";

// Wraps markdown-it's default fenced-code rendering with a copy button,
// without touching syntax highlighting (markdown-it-highlightjs/-prism run
// first and are left untouched — this only wraps their output).
export function applyCodeBlockCopyButton(md: any): void {
  const defaultFence =
    md.renderer.rules.fence ||
    function (tokens: any[], idx: number, options: any, _env: any, self: any) {
      return self.renderToken(tokens, idx, options);
    };

  md.renderer.rules.fence = (
    tokens: any[],
    idx: number,
    options: any,
    env: any,
    self: any,
  ) => {
    const rendered = defaultFence(tokens, idx, options, env, self);
    return `<div class="f4-code-block"><button class="f4-copy-btn" type="button" data-state="idle" aria-label="Copier"><span class="f4-icon">${ICONS.copy}</span><span class="f4-copy-label">Copier</span></button>${rendered}</div>`;
  };
}
