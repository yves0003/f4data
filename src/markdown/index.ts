import { applyCodeBlockCopyButton } from "./codeBlock";
import { applyRevealLinkRule } from "./revealLink";
import { applyImagePathRewrite } from "./image";

// One entry per custom HTML behaviour added on top of markdown-it's native
// rendering for the doc panel (DocPanelDiag). Add a file here and register
// it below to extend further.
export function applyCustomRenderers(md: any): any {
  applyCodeBlockCopyButton(md);
  applyRevealLinkRule(md);
  applyImagePathRewrite(md);
  return md;
}
