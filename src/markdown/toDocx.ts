import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Header,
  Footer,
  HeadingLevel,
  AlignmentType,
  TableOfContents,
  SequentialIdentifier,
  ImageRun,
  Table,
  TableRow,
  TableCell,
  ExternalHyperlink,
  FootnoteReferenceRun,
  PageBreak,
  PageNumber,
  LevelFormat,
  LineRuleType,
  BorderStyle,
  WidthType,
  patchDocument,
  PatchType,
  type IPatch,
  type FileChild,
  type NumberingDefinition,
} from "docx";
import { Math as DocxMath, MathParagraph, latexToMath, type MathComponent } from "docx/math";
import { imageSize } from "image-size";
import { existsSync, readFileSync } from "fs";
import path from "path";
import { env } from "vscode";
import { load as loadYaml } from "js-yaml";
import { applyRevealLinkRule } from "./revealLink";

const MarkdownIt = require("markdown-it");

export type ExportLanguage = "auto" | "en" | "fr";
type ResolvedExportLang = "en" | "fr";

export interface DocxExportOptions {
  includeCoverPage: boolean;
  includeTableOfContents: boolean;
  includeListOfTables: boolean;
  includeListOfFigures: boolean;
  exportLanguage: ExportLanguage;
  // Path to a company .docx template with a {{content}} placeholder in its
  // body. When set, the export is patched into that template (keeping its
  // own header/footer/logo/styles) instead of generating a document from
  // scratch — see buildWordDocument for why this bypasses the styles/
  // sections built for the from-scratch path entirely.
  templatePath?: string;
}

// The text baked into the exported .docx itself (titles, captions) is
// independent from VS Code's own display language — vscode.l10n.t() can't
// be forced to a language other than the editor's own, so these few
// strings get their own tiny, self-contained dictionary instead.
const DOC_STRINGS = {
  tableOfContents: { en: "Table of Contents", fr: "Table des matières" },
  listOfTables: { en: "List of Tables", fr: "Liste des tableaux" },
  listOfFigures: { en: "List of Figures", fr: "Liste des figures" },
  tablePrefix: { en: "Table", fr: "Tableau" },
  figurePrefix: { en: "Figure", fr: "Figure" },
  imageUnavailable: { en: "[Image unavailable: {0}]", fr: "[Image indisponible : {0}]" },
  versionHistory: { en: "Version History", fr: "Historique des versions" },
  versionColumn: { en: "Version", fr: "Version" },
  dateColumn: { en: "Date", fr: "Date" },
  authorColumn: { en: "Author", fr: "Auteur" },
  changesColumn: { en: "Changes", fr: "Modifications" },
} as const satisfies Record<string, Record<ResolvedExportLang, string>>;

function docText(key: keyof typeof DOC_STRINGS, lang: ResolvedExportLang, arg?: string): string {
  const template = DOC_STRINGS[key][lang];
  return arg !== undefined ? template.replace("{0}", arg) : template;
}

function resolveExportLang(setting: ExportLanguage): ResolvedExportLang {
  if (setting === "en" || setting === "fr") {
    return setting;
  }
  return env.language.toLowerCase().startsWith("fr") ? "fr" : "en";
}

// Known simplifications vs. the doc panel's own HTML rendering: KaTeX math
// and collapsible blocks aren't recreated (math source renders as literal
// text, collapsible content renders always-open), code blocks have no
// syntax-highlighting colors, and raw/literal HTML in the markdown source
// falls back to its stripped inner text.

const HEADING_LEVELS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
];

interface VersionHistoryEntry {
  version?: string;
  date?: string;
  author?: string;
  changes?: string;
}

interface DocFrontMatter {
  title?: string;
  history?: VersionHistoryEntry[];
  // The front matter's own top-level fields, unprocessed — used only by the
  // template path, where each one gets offered as its own named {{field}}
  // placeholder rather than being baked into a fixed cover block.
  fields: Record<string, unknown>;
}

// Best-effort: a doc author's front matter is free-form text they typed by
// hand, not a trusted machine format — malformed YAML or a value of the
// wrong shape degrades to "no metadata" rather than aborting the export.
function parseFrontMatter(raw: string | undefined): DocFrontMatter {
  if (!raw) {
    return { fields: {} };
  }
  let data: unknown;
  try {
    data = loadYaml(raw);
  } catch {
    return { fields: {} };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { fields: {} };
  }
  const obj = data as Record<string, unknown>;
  const result: DocFrontMatter = { fields: obj };
  if (typeof obj.title === "string" && obj.title.trim()) {
    result.title = obj.title.trim();
  }
  if (Array.isArray(obj.history)) {
    result.history = obj.history
      .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object")
      .map((entry) => ({
        version: typeof entry.version === "string" ? entry.version : String(entry.version ?? ""),
        date: typeof entry.date === "string" ? entry.date : String(entry.date ?? ""),
        author: typeof entry.author === "string" ? entry.author : "",
        changes: typeof entry.changes === "string" ? entry.changes : "",
      }));
  }
  return result;
}

// A front matter value shaped like "history" — a list of flat objects —
// rather than a one-off special case just for that field: any such field
// becomes its own {{field}} table placeholder in a template.
function isFlatObjectArray(value: unknown): value is Record<string, unknown>[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((entry) => !!entry && typeof entry === "object" && !Array.isArray(entry))
  );
}

// Column headers come from the object keys themselves (no per-field
// translation — this is for arbitrary author-defined front matter fields,
// unlike the dedicated, labeled version-history table used without a
// template).
function buildGenericObjectTable(entries: Record<string, unknown>[]): Table[] {
  const columns = Object.keys(entries[0]);
  if (columns.length === 0) {
    return [];
  }
  const headerRow = new TableRow({
    tableHeader: true,
    children: columns.map(
      (col) =>
        new TableCell({
          shading: { fill: "F2F2F2" },
          children: [new Paragraph({ children: [new TextRun({ text: col, bold: true })] })],
        }),
    ),
  });
  const dataRows = entries.map(
    (entry) =>
      new TableRow({
        children: columns.map(
          (col) => new TableCell({ children: [new Paragraph({ text: String(entry[col] ?? "") })] }),
        ),
      }),
  );
  return [new Table({ rows: [headerRow, ...dataRows], width: { size: 100, type: WidthType.PERCENTAGE }, borders: TABLE_GRID_BORDERS })];
}

const ORDERED_LIST_NUMBERING: NumberingDefinition = {
  reference: "f4data-ordered-list",
  levels: [0, 1, 2].map((level) => ({
    level,
    format: LevelFormat.DECIMAL,
    text: `%${level + 1}.`,
    alignment: AlignmentType.START,
  })),
};

const MAX_IMAGE_WIDTH_PX = 500;
const SUPPORTED_IMAGE_TYPES = new Set(["png", "jpg", "gif", "bmp"]);

// A bare Table has no visible borders at all — Word's own default for a new
// table ("Table Grid") is a thin single-line border on every edge.
const TABLE_GRID_BORDER = { style: BorderStyle.SINGLE, size: 4, color: "BFBFBF" };
const TABLE_GRID_BORDERS = {
  top: TABLE_GRID_BORDER,
  bottom: TABLE_GRID_BORDER,
  left: TABLE_GRID_BORDER,
  right: TABLE_GRID_BORDER,
  insideHorizontal: TABLE_GRID_BORDER,
  insideVertical: TABLE_GRID_BORDER,
};

type DocxNode = Paragraph | Table;

type Ctx = {
  docDir: string;
  lang: ResolvedExportLang;
  tableCount: number;
  figureCount: number;
  footnotes: Map<number, DocxNode[]>;
};

function createExportMarkdownIt(): { md: any; frontMatter: { raw?: string } } {
  const frontMatter: { raw?: string } = {};
  const md = new MarkdownIt({ html: true, linkify: true })
    .use(require("markdown-it-task-lists"))
    .use(require("markdown-it-footnote"))
    .use(require("markdown-it-front-matter"), (raw: string) => {
      // Still stripped from the rendered body, same as the doc panel's own
      // renderer — just also captured here for title/version-history use.
      frontMatter.raw = raw;
    })
    .use(require("markdown-it-emoji").full)
    .use(require("@vscode/markdown-it-katex").default);
  applyRevealLinkRule(md);
  md.linkify.set({ fuzzyLink: false });
  return { md, frontMatter };
}

function findMatchingClose(
  tokens: any[],
  startIndex: number,
  openType: string,
  closeType: string,
): number {
  let depth = 1;
  for (let j = startIndex + 1; j < tokens.length; j++) {
    if (tokens[j].type === openType) {
      depth++;
    } else if (tokens[j].type === closeType) {
      depth--;
      if (depth === 0) {
        return j;
      }
    }
  }
  return tokens.length - 1;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

// Extracts the trailing footnote_block_open/close span markdown-it-footnote
// appends at the very end of the token stream, so it can be rendered via
// docx's own footnote mechanism instead of inline, where it was never meant
// to be read.
function extractFootnoteBlock(tokens: any[]): { bodyTokens: any[]; footnoteTokens: any[] } {
  const startIdx = tokens.findIndex((t) => t.type === "footnote_block_open");
  if (startIdx === -1) {
    return { bodyTokens: tokens, footnoteTokens: [] };
  }
  const endIdx = findMatchingClose(tokens, startIdx, "footnote_block_open", "footnote_block_close");
  return {
    bodyTokens: [...tokens.slice(0, startIdx), ...tokens.slice(endIdx + 1)],
    footnoteTokens: tokens.slice(startIdx + 1, endIdx),
  };
}

function collectFootnotes(footnoteTokens: any[], ctx: Ctx): void {
  let i = 0;
  while (i < footnoteTokens.length) {
    const t = footnoteTokens[i];
    if (t.type !== "footnote_open") {
      i++;
      continue;
    }
    const id = t.meta?.id;
    const end = findMatchingClose(footnoteTokens, i, "footnote_open", "footnote_close");
    const inner = footnoteTokens.slice(i + 1, end).filter((tok) => tok.type !== "footnote_anchor");
    ctx.footnotes.set(id, convertTokens(inner, ctx));
    i = end + 1;
  }
}

const TABLE_CAPTION_RE = /^Table\s*:\s*(.+)$/i;

function readSimpleTextParagraph(tokens: any[], index: number): { text: string } | null {
  if (tokens[index]?.type !== "paragraph_open") {
    return null;
  }
  const inline = tokens[index + 1];
  if (!inline || inline.type !== "inline" || tokens[index + 2]?.type !== "paragraph_close") {
    return null;
  }
  const kids = inline.children ?? [];
  if (kids.length !== 1 || kids[0].type !== "text") {
    return null;
  }
  return { text: kids[0].content };
}

// Pandoc's convention: a paragraph reading "Table: <caption>" immediately
// before or after a table names it, instead of the generic "Tableau N" —
// reused here rather than inventing a one-off syntax of our own.
function extractTableCaptions(tokens: any[]): any[] {
  const out: any[] = [];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t.type !== "table_open") {
      out.push(t);
      i++;
      continue;
    }
    let caption: string | undefined;
    if (out.length >= 3) {
      const before = readSimpleTextParagraph(out, out.length - 3);
      if (before && TABLE_CAPTION_RE.test(before.text)) {
        caption = before.text.replace(TABLE_CAPTION_RE, "$1").trim();
        out.length -= 3;
      }
    }
    const end = findMatchingClose(tokens, i, "table_open", "table_close");
    out.push(t, ...tokens.slice(i + 1, end + 1));
    i = end + 1;
    if (!caption) {
      const after = readSimpleTextParagraph(tokens, i);
      if (after && TABLE_CAPTION_RE.test(after.text)) {
        caption = after.text.replace(TABLE_CAPTION_RE, "$1").trim();
        i += 3;
      }
    }
    if (caption) {
      t.f4Caption = caption;
    }
  }
  return out;
}

// latexToMath throws on a LaTeX command/environment it doesn't recognize or
// on malformed input — falls back to the literal source (with its original
// $ delimiters) rather than letting one bad formula abort the whole export.
function tryLatexToMath(latex: string): MathComponent[] | null {
  try {
    return [...latexToMath(latex)];
  } catch {
    return null;
  }
}

function buildInlineMath(latex: string): any {
  const components = tryLatexToMath(latex);
  return components ? new DocxMath({ children: components }) : new TextRun({ text: `$${latex}$` });
}

function buildBlockMath(latex: string): Paragraph {
  const components = tryLatexToMath(latex);
  return components
    ? new Paragraph({ children: [new MathParagraph({ children: [new DocxMath({ children: components })] })] })
    : new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun(`$$${latex}$$`)] });
}

function buildImageRun(token: any, ctx: Ctx): ImageRun | null {
  const src: string = token.attrGet ? token.attrGet("src") : "";
  if (!src || /^(https?:|data:)/i.test(src)) {
    return null;
  }
  const resolved = path.resolve(ctx.docDir, src);
  if (!existsSync(resolved)) {
    return null;
  }
  let data: Buffer;
  try {
    data = readFileSync(resolved);
  } catch {
    return null;
  }
  let dims: { width: number; height: number; type?: string };
  try {
    dims = imageSize(data);
  } catch {
    return null;
  }
  if (!dims.type || !SUPPORTED_IMAGE_TYPES.has(dims.type)) {
    return null;
  }
  const scale = Math.min(1, MAX_IMAGE_WIDTH_PX / dims.width);
  return new ImageRun({
    type: dims.type as "png" | "jpg" | "gif" | "bmp",
    data,
    transformation: {
      width: Math.round(dims.width * scale),
      height: Math.round(dims.height * scale),
    },
  });
}

// A paragraph whose only content is one image is treated as a captioned
// figure (the common convention in these docs: images on their own line),
// rather than a plain paragraph — needed for the "Liste des figures" field.
function tryConvertFigure(inline: any, ctx: Ctx): Paragraph[] | null {
  const kids = inline?.children ?? [];
  if (kids.length !== 1 || kids[0].type !== "image") {
    return null;
  }
  const imgToken = kids[0];
  const alt: string = imgToken.content || "";
  const run = buildImageRun(imgToken, ctx);
  ctx.figureCount++;
  const imageParagraph = run
    ? new Paragraph({ alignment: AlignmentType.CENTER, children: [run] })
    : new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({
            text: docText("imageUnavailable", ctx.lang, alt || imgToken.attrGet?.("src") || "?"),
            italics: true,
            color: "999999",
          }),
        ],
      });
  const captionChildren: any[] = [
    new TextRun({ text: `${docText("figurePrefix", ctx.lang)} `, italics: true, size: 18 }),
    new SequentialIdentifier("Figure"),
  ];
  if (alt) {
    captionChildren.push(new TextRun({ text: ` : ${alt}`, italics: true, size: 18 }));
  }
  return [imageParagraph, new Paragraph({ alignment: AlignmentType.CENTER, children: captionChildren })];
}

function convertCodeBlock(token: any): Paragraph[] {
  const lines: string[] = (token.content ?? "").replace(/\n$/, "").split("\n");
  const children: TextRun[] = [];
  lines.forEach((line: string, idx: number) => {
    children.push(new TextRun({ text: line || " ", font: "Consolas", size: 20 }));
    if (idx < lines.length - 1) {
      children.push(new TextRun({ text: "", break: 1 }));
    }
  });
  return [
    new Paragraph({
      children,
      shading: { fill: "F2F2F2" },
      // Overrides the document's 1.15 default: code reads better single-
      // spaced, and Word itself defaults to single spacing for code.
      spacing: { before: 120, after: 120, line: 240, lineRule: LineRuleType.AUTO },
    }),
  ];
}

function convertInline(children: any[], ctx: Ctx, forceBold = false): any[] {
  const out: any[] = [];
  let bold = forceBold;
  let italics = false;
  let linkRuns: any[] | null = null;
  let linkHref = "";
  // Word colors/underlines a hyperlink's text via its built-in "Hyperlink"
  // character style — ExternalHyperlink alone makes the text clickable but
  // leaves it looking like plain text otherwise.
  let insideHttpLink = false;

  const flushLink = () => {
    if (linkRuns) {
      if (/^(https?:|mailto:)/i.test(linkHref)) {
        out.push(new ExternalHyperlink({ children: linkRuns, link: linkHref }));
      } else {
        out.push(...linkRuns);
      }
    }
    linkRuns = null;
    linkHref = "";
    insideHttpLink = false;
  };
  const push = (run: any) => {
    if (linkRuns) {
      linkRuns.push(run);
    } else {
      out.push(run);
    }
  };

  for (const c of children ?? []) {
    switch (c.type) {
      case "text":
        if (c.content) {
          push(new TextRun({ text: c.content, bold, italics, style: insideHttpLink ? "Hyperlink" : undefined }));
        }
        break;
      case "strong_open":
        bold = true;
        break;
      case "strong_close":
        bold = forceBold;
        break;
      case "em_open":
        italics = true;
        break;
      case "em_close":
        italics = false;
        break;
      case "code_inline":
        push(new TextRun({ text: c.content, font: "Consolas", shading: { fill: "F2F2F2" } }));
        break;
      case "link_open":
        flushLink();
        linkHref = c.attrGet ? c.attrGet("href") ?? "" : "";
        insideHttpLink = /^(https?:|mailto:)/i.test(linkHref);
        linkRuns = [];
        break;
      case "link_close":
        flushLink();
        break;
      case "footnote_ref": {
        const id = c.meta?.id;
        const content = ctx.footnotes.get(id);
        push(new FootnoteReferenceRun(content && content.length ? { children: content } : 1));
        break;
      }
      case "softbreak":
      case "hardbreak":
        push(new TextRun({ text: "", break: 1 }));
        break;
      case "emoji":
        push(new TextRun({ text: c.content, bold, italics }));
        break;
      case "math_inline":
      case "math_inline_block":
        push(buildInlineMath(c.content));
        break;
      case "image": {
        const run = buildImageRun(c, ctx);
        if (run) {
          push(run);
        }
        break;
      }
      case "html_inline": {
        const revealMatch = /<a href="command:f4data\.revealInSidebar[^"]*">([^<]*)<\/a>/.exec(c.content);
        if (revealMatch) {
          push(new TextRun({ text: decodeHtmlEntities(revealMatch[1]), bold: true }));
        } else if (!/task-list-item-checkbox/.test(c.content)) {
          const text = c.content.replace(/<[^>]+>/g, "");
          if (text) {
            push(new TextRun({ text, bold, italics }));
          }
        }
        break;
      }
      default:
        break;
    }
  }
  flushLink();
  return out;
}

function convertTableRow(tokens: any[], isHeader: boolean, ctx: Ctx): TableRow {
  const cells: TableCell[] = [];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t.type === "th_open" || t.type === "td_open") {
      const inline = tokens[i + 1];
      cells.push(
        new TableCell({
          shading: isHeader ? { fill: "F2F2F2" } : undefined,
          children: [new Paragraph({ children: convertInline(inline?.children ?? [], ctx, isHeader) })],
        }),
      );
      i += 3;
      continue;
    }
    i++;
  }
  return new TableRow({ children: cells, tableHeader: isHeader });
}

function convertTable(tokens: any[], ctx: Ctx, caption?: string): DocxNode[] {
  const rows: TableRow[] = [];
  let inHead = false;
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t.type === "thead_open") {
      inHead = true;
      i++;
      continue;
    }
    if (t.type === "thead_close") {
      inHead = false;
      i++;
      continue;
    }
    if (t.type === "tr_open") {
      const end = findMatchingClose(tokens, i, "tr_open", "tr_close");
      rows.push(convertTableRow(tokens.slice(i + 1, end), inHead, ctx));
      i = end + 1;
      continue;
    }
    i++;
  }
  ctx.tableCount++;
  const captionChildren: any[] = [
    new TextRun({ text: `${docText("tablePrefix", ctx.lang)} `, italics: true, size: 18 }),
    new SequentialIdentifier("Table"),
  ];
  if (caption) {
    captionChildren.push(new TextRun({ text: ` : ${caption}`, italics: true, size: 18 }));
  }
  const captionParagraph = new Paragraph({ children: captionChildren });
  const table = new Table({
    rows,
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: TABLE_GRID_BORDERS,
  });
  return [captionParagraph, table];
}

// A version-history table on the cover page, from the doc's own front
// matter (see parseFrontMatter) rather than from markdown content — the
// one piece of exported content that comes from outside the doc's body.
function buildVersionHistoryTable(entries: VersionHistoryEntry[], lang: ResolvedExportLang): FileChild[] {
  const columns: Array<{ key: keyof VersionHistoryEntry; label: string }> = [
    { key: "version", label: docText("versionColumn", lang) },
    { key: "date", label: docText("dateColumn", lang) },
    { key: "author", label: docText("authorColumn", lang) },
    { key: "changes", label: docText("changesColumn", lang) },
  ];
  const headerRow = new TableRow({
    tableHeader: true,
    children: columns.map(
      (col) =>
        new TableCell({
          shading: { fill: "F2F2F2" },
          children: [new Paragraph({ children: [new TextRun({ text: col.label, bold: true })] })],
        }),
    ),
  });
  const dataRows = entries.map(
    (entry) =>
      new TableRow({
        children: columns.map(
          (col) => new TableCell({ children: [new Paragraph({ text: entry[col.key] || "" })] }),
        ),
      }),
  );
  return [
    new Paragraph({ text: docText("versionHistory", lang), heading: HeadingLevel.HEADING_2 }),
    new Table({
      rows: [headerRow, ...dataRows],
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: TABLE_GRID_BORDERS,
    }),
  ];
}

function convertListItem(
  tokens: any[],
  ordered: boolean,
  level: number,
  isTask: boolean,
  ctx: Ctx,
): DocxNode[] {
  const out: DocxNode[] = [];
  let i = 0;
  let firstParagraph = true;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t.type === "paragraph_open") {
      const inline = tokens[i + 1];
      let kids = inline?.children ?? [];
      const prefix: TextRun[] = [];
      if (isTask && firstParagraph && kids[0]?.type === "html_inline") {
        const checked = /checked/.test(kids[0].content);
        prefix.push(new TextRun(checked ? "☑ " : "☐ "));
        kids = kids.slice(1);
      }
      const runs = [...prefix, ...convertInline(kids, ctx)];
      out.push(
        new Paragraph({
          children: runs,
          ...(isTask ? {} : ordered ? { numbering: { reference: ORDERED_LIST_NUMBERING, level } } : { bullet: { level } }),
        }),
      );
      i += 3;
      firstParagraph = false;
      continue;
    }
    if (t.type === "bullet_list_open" || t.type === "ordered_list_open") {
      const closeType = t.type.replace("_open", "_close");
      const end = findMatchingClose(tokens, i, t.type, closeType);
      out.push(...convertList(tokens.slice(i + 1, end), t.type === "ordered_list_open", level + 1, ctx));
      i = end + 1;
      continue;
    }
    i++;
  }
  return out;
}

function convertList(tokens: any[], ordered: boolean, level: number, ctx: Ctx): DocxNode[] {
  const out: DocxNode[] = [];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t.type !== "list_item_open") {
      i++;
      continue;
    }
    const isTask = (t.attrs ?? []).some((a: [string, string]) => a[0] === "class" && /task-list-item/.test(a[1]));
    const end = findMatchingClose(tokens, i, "list_item_open", "list_item_close");
    out.push(...convertListItem(tokens.slice(i + 1, end), ordered, level, isTask, ctx));
    i = end + 1;
  }
  return out;
}

function convertTokens(tokens: any[], ctx: Ctx, indentLevel = 0): DocxNode[] {
  const out: DocxNode[] = [];
  const indent = indentLevel ? { left: 400 * indentLevel } : undefined;
  const border = indentLevel
    ? { left: { style: BorderStyle.SINGLE, size: 6, color: "CCCCCC", space: 8 } }
    : undefined;
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    switch (t.type) {
      case "heading_open": {
        const level = Number(t.tag.slice(1));
        const inline = tokens[i + 1];
        out.push(
          new Paragraph({
            heading: HEADING_LEVELS[level - 1] ?? HeadingLevel.HEADING_6,
            children: convertInline(inline?.children ?? [], ctx),
          }),
        );
        i += 3;
        break;
      }
      case "paragraph_open": {
        const inline = tokens[i + 1];
        const figure = tryConvertFigure(inline, ctx);
        if (figure) {
          out.push(...figure);
        } else {
          out.push(new Paragraph({ children: convertInline(inline?.children ?? [], ctx), indent, border }));
        }
        i += 3;
        break;
      }
      case "fence":
      case "code_block":
        out.push(...convertCodeBlock(t));
        i += 1;
        break;
      case "math_block":
        out.push(buildBlockMath(t.content));
        i += 1;
        break;
      case "hr":
        out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "CCCCCC" } } }));
        i += 1;
        break;
      case "blockquote_open": {
        const end = findMatchingClose(tokens, i, "blockquote_open", "blockquote_close");
        out.push(...convertTokens(tokens.slice(i + 1, end), ctx, indentLevel + 1));
        i = end + 1;
        break;
      }
      case "bullet_list_open":
      case "ordered_list_open": {
        const closeType = t.type.replace("_open", "_close");
        const end = findMatchingClose(tokens, i, t.type, closeType);
        out.push(...convertList(tokens.slice(i + 1, end), t.type === "ordered_list_open", 0, ctx));
        i = end + 1;
        break;
      }
      case "table_open": {
        const end = findMatchingClose(tokens, i, "table_open", "table_close");
        out.push(...convertTable(tokens.slice(i + 1, end), ctx, t.f4Caption));
        i = end + 1;
        break;
      }
      default:
        i += 1;
    }
  }
  return out;
}

export async function buildWordDocument(
  docPath: string,
  dictionaryName: string,
  options: DocxExportOptions,
): Promise<Buffer> {
  const raw = existsSync(docPath) ? readFileSync(docPath, "utf-8") : "";
  const { md, frontMatter: frontMatterCapture } = createExportMarkdownIt();
  const env: any = {};
  const allTokens = md.parse(raw, env);
  const meta = parseFrontMatter(frontMatterCapture.raw);

  const ctx: Ctx = {
    docDir: path.dirname(docPath),
    lang: resolveExportLang(options.exportLanguage),
    tableCount: 0,
    figureCount: 0,
    footnotes: new Map(),
  };

  const { bodyTokens, footnoteTokens } = extractFootnoteBlock(allTokens);
  if (footnoteTokens.length) {
    collectFootnotes(extractTableCaptions(footnoteTokens), ctx);
  }
  const bodyChildren = convertTokens(extractTableCaptions(bodyTokens), ctx);

  const title = meta.title || path.basename(docPath, path.extname(docPath));

  const coverChildren: FileChild[] = options.includeCoverPage
    ? [
        new Paragraph({ text: "", spacing: { before: 2400 } }),
        new Paragraph({ text: title, heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 300 },
          children: [new TextRun({ text: dictionaryName, italics: true, color: "666666" })],
        }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 200 },
          children: [new TextRun({ text: new Date().toLocaleDateString(), color: "888888", size: 20 })],
        }),
        ...(meta.history && meta.history.length > 0
          ? [
              new Paragraph({ text: "", spacing: { before: 600 } }),
              ...buildVersionHistoryTable(meta.history, ctx.lang),
            ]
          : []),
        new Paragraph({ children: [new PageBreak()] }),
      ]
    : [];

  const frontMatter: FileChild[] = [];
  if (options.includeTableOfContents) {
    const title = docText("tableOfContents", ctx.lang);
    frontMatter.push(
      new Paragraph({ text: title, heading: HeadingLevel.HEADING_1 }),
      new TableOfContents(title, { hyperlink: true, headingStyleRange: "1-3" }),
      new Paragraph({ children: [new PageBreak()] }),
    );
  }
  if (options.includeListOfTables && ctx.tableCount > 0) {
    const title = docText("listOfTables", ctx.lang);
    frontMatter.push(
      new Paragraph({ text: title, heading: HeadingLevel.HEADING_1 }),
      new TableOfContents(title, { captionLabelIncludingNumbers: "Table", hyperlink: true }),
      new Paragraph({ children: [new PageBreak()] }),
    );
  }
  if (options.includeListOfFigures && ctx.figureCount > 0) {
    const title = docText("listOfFigures", ctx.lang);
    frontMatter.push(
      new Paragraph({ text: title, heading: HeadingLevel.HEADING_1 }),
      new TableOfContents(title, { captionLabelIncludingNumbers: "Figure", hyperlink: true }),
      new Paragraph({ children: [new PageBreak()] }),
    );
  }

  // A company template keeps its own header/footer/logo/styles — we only
  // ever fill in the single {{content}} spot it defines, as one continuous
  // flow (no separate sections/page-numbering-restart: those are a property
  // of the template's own section structure, not something a patch can add).
  if (options.templatePath && existsSync(options.templatePath)) {
    // Unlike the from-scratch path, a template owns its own cover-page
    // layout — {{content}} holds only the TOC/lists/body, and every other
    // front matter field is offered as its own named placeholder instead of
    // being folded into a fixed title/subtitle/history block.
    const patches: Record<string, IPatch> = {
      content: { type: PatchType.DOCUMENT, children: [...frontMatter, ...bodyChildren] },
    };
    for (const [key, value] of Object.entries(meta.fields)) {
      if (key === "content") {
        continue; // reserved for the generated TOC/lists/body
      }
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        patches[key] = { type: PatchType.PARAGRAPH, children: [new TextRun(String(value))] };
      } else if (isFlatObjectArray(value)) {
        const tableBlock = buildGenericObjectTable(value);
        if (tableBlock.length > 0) {
          patches[key] = { type: PatchType.DOCUMENT, children: tableBlock };
        }
      }
    }
    const patched = await patchDocument({
      outputType: "nodebuffer",
      data: readFileSync(options.templatePath),
      patches,
    });
    return patched;
  }

  const sections: any[] = [];
  if (options.includeCoverPage) {
    sections.push({ properties: { titlePage: true }, children: coverChildren });
  }

  const dictHeader = () =>
    new Header({
      children: [
        new Paragraph({
          alignment: AlignmentType.RIGHT,
          children: [new TextRun({ text: dictionaryName, size: 18, color: "888888" })],
        }),
      ],
    });

  if (frontMatter.length > 0) {
    // Drop the trailing page-break paragraph: this front matter now ends
    // its own section, and the section break below already starts the
    // body on a new page — no page number here, only the body counts.
    frontMatter.pop();
    sections.push({
      headers: { default: dictHeader() },
      children: frontMatter,
    });
  }

  sections.push({
    properties: { page: { pageNumbers: { start: 1 } } },
    headers: { default: dictHeader() },
    footers: {
      default: new Footer({
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [
              new TextRun({ children: [PageNumber.CURRENT] }),
              new TextRun(" / "),
              new TextRun({ children: [PageNumber.TOTAL_PAGES] }),
            ],
          }),
        ],
      }),
    },
    children: bodyChildren,
  });

  // Spacing above/below every heading level, so a title doesn't sit flush
  // against the paragraph text right before or after it.
  const HEADING_SPACING = { before: 240, after: 120 };
  // Default for every other paragraph (style "Normal"), so regular
  // paragraphs get a gap between them too, not just around headings.
  // line: 276 + lineRule "auto" is Word's own default line spacing (1.15).
  const PARAGRAPH_SPACING = { after: 120, line: 276, lineRule: LineRuleType.AUTO };
  // The classic Word "Office" theme's Heading 1-6/Title color (Accent 1,
  // darker 25%), rather than plain black.
  const HEADING_BLUE = "2E74B5";
  // docx's "size" is in half-points (22 = 11pt), not a "11pt" string — that
  // string form writes an invalid w:sz value Word doesn't reliably read.
  const doc = new Document({
    sections,
    styles: {
      default: {
        document: {
          run: { font: "Calibri", size: 22 }, // 11pt
          paragraph: { spacing: PARAGRAPH_SPACING, alignment: AlignmentType.LEFT, keepLines: true },
        },
        title: {
          run: { font: "Calibri", size: 56, bold: true, color: HEADING_BLUE }, // 28pt, matching the heading cascade
          paragraph: { keepNext: true },
        },
        heading1: {
          run: { font: "Calibri", size: 32, bold: true, color: HEADING_BLUE }, // 16pt
          paragraph: { spacing: HEADING_SPACING, keepNext: true },
        },
        heading2: {
          run: { font: "Calibri", size: 28, bold: true, color: HEADING_BLUE }, // 14pt
          paragraph: { spacing: HEADING_SPACING, keepNext: true },
        },
        heading3: {
          run: { font: "Calibri", size: 24, bold: true, color: HEADING_BLUE }, // 12pt
          paragraph: { spacing: HEADING_SPACING, keepNext: true },
        },
        heading4: {
          run: { font: "Calibri", size: 22, bold: true, color: HEADING_BLUE }, // 11pt
          paragraph: { spacing: HEADING_SPACING, keepNext: true },
        },
        heading5: {
          run: { font: "Calibri", size: 22, italics: true, color: HEADING_BLUE }, // 11pt
          paragraph: { spacing: HEADING_SPACING, keepNext: true },
        },
        heading6: {
          run: { font: "Calibri", size: 20, italics: true, color: HEADING_BLUE }, // 10pt
          paragraph: { spacing: HEADING_SPACING, keepNext: true },
        },
        listParagraph: { paragraph: { contextualSpacing: true } },
      },
    },
  });
  return Packer.toBuffer(doc);
}
