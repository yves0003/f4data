// Shorthand syntax for linking to a dictionary/table/variable from inside a
// doc .md file, resolved by DocPanelDiag's own markdown-it instance (never
// the native VS Code preview, which doesn't trust command: links at all):
//   [[table]]            table in the dictionary the doc belongs to
//   [[table.var]]        variable in the dictionary the doc belongs to
//   [[dict:table]]       table in another, explicitly named dictionary
//   [[dict:table.var]]   variable in another, explicitly named dictionary
// Renders to a <a href="command:f4data.revealInSidebar?...)"> link.
const REF_RE = /^\[\[\s*(?:([^[\]:.]+):)?([^[\]:.]+?)(?:\.([^[\]:.]+?))?\s*\]\]/;

export function applyRevealLinkRule(md: any): void {
  md.inline.ruler.before(
    "link",
    "f4data_ref",
    (state: any, silent: boolean) => {
      if (state.src[state.pos] !== "[" || state.src[state.pos + 1] !== "[") {
        return false;
      }
      const match = REF_RE.exec(state.src.slice(state.pos));
      if (!match) {
        return false;
      }
      if (silent) {
        return true;
      }
      const [full, dict, table, variable] = match;
      const dictionary = (dict || state.env?.f4dataDictionary || "").trim();
      const tableName = table.trim();
      const varName = variable ? variable.trim() : undefined;
      const args = JSON.stringify([dictionary, tableName, varName]);
      const href = `command:f4data.revealInSidebar?${encodeURIComponent(args)}`;
      const label = varName ? `${tableName}.${varName}` : tableName;

      const token = state.push("html_inline", "", 0);
      token.content = `<a href="${href}">${md.utils.escapeHtml(label)}</a>`;
      state.pos += full.length;
      return true;
    },
  );
}
