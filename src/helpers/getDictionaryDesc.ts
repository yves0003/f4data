import { readFile } from "fs/promises";
import { Tokenizer } from "./Tokenizer";

// Matches "desc" then an optional space then ':' then the rest — so
// "@desc: text", "@desc : text" and "@desc:text" all extract just "text".
// A fixed slice(5) (assuming "desc:" glued together with no space) leaves
// the ':' in the result whenever the author wrote a space before it.
const DESC_PROP_PATTERN = /^desc\s*:\s*(.*)$/;

// Extracts the @desc prop from a .rd file using the Tokenizer only — not the
// full Parser. Tokenizing is a cheap linear scan; the Parser additionally
// builds the full tables/variables/enums/refs AST, which is unnecessary (and
// comparatively costly on large dictionaries) just to read one line.
export async function getDictionaryDesc(filePath: string): Promise<string> {
  try {
    const content = await readFile(filePath, "utf-8");
    const tokenizer = new Tokenizer();
    tokenizer.init(content);

    let token = tokenizer.getNextToken();
    while (token) {
      if (token.type === "PROPS") {
        const value = token.value.slice(1).trim();
        const match = value.match(DESC_PROP_PATTERN);
        if (match) {
          return match[1].trim();
        }
      }
      token = tokenizer.getNextToken();
    }
    return "";
  } catch {
    return "";
  }
}
