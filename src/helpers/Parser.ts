// @ts-check
import { Spec, Tokenizer } from "./Tokenizer";

export type ParseError = { message: string; line: number };

export class Parser {
  private _tokenizer = new Tokenizer();
  private _lookahead: ReturnType<Tokenizer["getNextToken"]> = undefined;
  private _lastLine = 0;
  private errors: ParseError[] = [];

  private pushError(message: string, line?: number) {
    this.errors.push({ message, line: line ?? this._lastLine });
  }

  private _advance() {
    const next = this._tokenizer.getNextToken();
    if (next) this._lastLine = next.line;
    return next;
  }

  parse(string: string) {
    this.errors = [];
    this._lastLine = 0;
    this._tokenizer.init(string);
    this._lookahead = this._advance();
    const body = [];
    while (this._lookahead !== null) {
      try {
        body.push(this.parseStatement());
      } catch (e) {
        // This catch block is a safeguard if any unexpected throws remain
        this.pushError((e as Error).message);
        this._recoverFromError();
      }
    }
    return {
      type: "Program",
      body,
      errors: this.errors,
    };
    //return this.parseProgram();
  }

  parseProgram() {
    const body = [];
    while (this._lookahead !== null) {
      body.push(this.parseStatement());
    }
    return {
      type: "Program",
      body,
    };
  }

  private parseStatement() {
    switch (this._lookahead?.type) {
      case "PROPS":
        return this.parseProps();
      case "DEFINITION":
        return this.parseDefinition();
      case "TABLE":
        return this.parseTable();
      case "REF":
        return this.parseRef();
      case "ENUM": // Add this case
        return this.parseEnum();
      default:
        this.pushError(
          `Unexpected token '${this._lookahead?.value as string}' of type '${
            this._lookahead?.type as string
          }'`,
          this._lookahead?.line
        );
        //throw new Error(`Unexpected token: ${this._lookahead?.type || "Not found"}`);
        if ((this._lookahead?.type as string) === "RBRACE") {
          // A stray closing brace with no open table/enum at this level
          // (e.g. the orphaned '}' of a table whose body bailed out early).
          // _recoverFromError() stops right in front of RBRACE on purpose,
          // for callers that are themselves about to consume it — but at
          // the top level nothing does, so it would sit here forever and
          // this default case would re-fire on it endlessly. Consume it.
          this._eat("RBRACE");
        } else {
          this._recoverFromError();
        }
        return null;
    }
  }

  private parseEnum() {
    this._eat("ENUM");
    const allNames = this.parseMultiQualifiedName();
    //const name = this._eat("IDENTIFIER")?.value;
    const [last_table, last_name] = allNames.slice(-1)!;
    // Require opening brace `{`
    if (this._lookahead?.type !== "LBRACE") {
      this.pushError(
        `Expected '{' after enum name '${last_name || ""}'`,
        this._lookahead?.line
      );
      this._recoverFromError();
      return {
        type: "Enum",
        name: last_name,
        table: last_table || "Global",
        members: [],
        incomplete: true,
      };
    }

    this._eat("LBRACE");

    while ((this._lookahead?.type as string) === "NEWLINE") {
      this._eat("NEWLINE");
    }

    let members = [];
    while (
      this._lookahead &&
      (this._lookahead?.type as string) !== "RBRACE" &&
      this._lookahead !== null
    ) {
      // Skip newlines between members
      //while ((this._lookahead?.type as string) === "NEWLINE") this._eat("NEWLINE");
      if ((this._lookahead?.type as string) === "NEWLINE") {
        break;
      }
      if ((this._lookahead?.type as string) === "RBRACE") {
        break;
      }

      members.push(this.parseEnumMember());
    }

    this._eat("RBRACE");

    return {
      type: "Enum",
      allEnum: allNames.map((a) => ({
        type: "Enum",
        table: a[0] || "Global",
        name: a[1],
        members: members,
      })),
    };
  }

  private parseEnumMember() {
    const key = this.parseEnumKey();
    let description = "";
    let note = "";

    // Parse description (after optional colon)
    if (this._lookahead?.type === "COLON") {
      this._eat("COLON");
      description = this.collectTokensUntil(["NEWLINE", "LBRACKET", "RBRACE"]);
      //description = this.collectTokensUntil(["LBRACKET", "NEWLINE"]);
    }

    // Parse note (e.g., `[note: '...']`)
    if (this._lookahead?.type === "LBRACKET") {
      note = this.parseNote2();
    }
    if (this._lookahead?.type === "NEWLINE") {
      this._eat("NEWLINE");
    }

    return { key, description: description.trim(), note };
  }

  private collectTokensUntil(stopTypes: string[]): string {
    let tokens = "";
    let line = this._lookahead?.line;
    while (
      this._lookahead &&
      !stopTypes.includes(this._lookahead.type as string) &&
      line === this._lookahead.line
    ) {
      const token = this._eat(this._lookahead.type);
      if (token) {
        // A description written as a single quoted string (e.g. "revu"
        // instead of bare words) tokenizes as one STRING/TRIPLE_QUOTE_STRING
        // token whose raw value still carries its own quote marks — strip
        // them here, same as parseString() does, instead of leaking them
        // into the description text.
        const value =
          token.type === "STRING"
            ? token.value.slice(1, -1)
            : token.type === "TRIPLE_QUOTE_STRING"
              ? token.value.slice(3, -3)
              : token.value;
        tokens += value + " ";
      }
    }
    return tokens.trim();
  }

  private parseNote2(): string {
    this._eat("LBRACKET");
    this._eat("NOTE");
    this._eat("COLON");
    const noteValue = this.parseString(); // Handles STRING or TRIPLE_QUOTE_STRING
    this._eat("RBRACKET");
    return noteValue ? noteValue : "";
  }

  // Enum member keys (the codes themselves — "ref", "table", "active", "0")
  // are free-form labels, not names that could be mistaken for the start of
  // another statement the way a column name could — we're always already
  // inside an open enum body here. So every keyword type is fair game as
  // key text, not just the narrower set eatName() allows for names.
  private static readonly KEYWORD_TYPES_AS_ENUM_KEY = [
    "TABLE",
    "REF",
    "ENUM",
    "AS",
    "NOTE",
    "PERIOD",
    "FREQ",
  ];

  private parseEnumKey(): string {
    if (this._lookahead?.type === "STRING") {
      const token = this._eat("STRING");
      return token ? token.value.slice(1, -1) : ""; // Remove quotes
    }
    const type = this._lookahead?.type as string | undefined;
    const eatType = (
      type && Parser.KEYWORD_TYPES_AS_ENUM_KEY.includes(type)
        ? type
        : "IDENTIFIER"
    ) as (typeof Spec)[0][1];
    const token = this._eat(eatType);
    return token ? token.value : "";
  }

  private _recoverFromError() {
    while (this._lookahead !== null) {
      if (
        this._lookahead &&
        (this._lookahead.type === "DEFINITION" ||
          this._lookahead.type === "TABLE" ||
          this._lookahead.type === "REF" ||
          this._lookahead.type === "RBRACE")
      ) {
        break;
      }
      this._lookahead = this._advance();
    }
  }

  private parseRef() {
    this._eat("REF");
    this._eat("COLON");
    const left = this.parseQualifiedName().join(".");
    const relationshipToken = this._eat("RELATIONAL_OPERATOR");
    const relationship = relationshipToken ? relationshipToken.value : "";
    const right = this.parseQualifiedName().join(".");
    return { type: "Ref", left, relationship, right };
  }

  private parseTable() {
    this._eat("TABLE");
    const [library, name] = this.parseQualifiedName();
    const alias = this.parseAlias();

    // Check for required LBRACE
    if (this._lookahead?.type !== "LBRACE") {
      this.pushError(
        "Missing '{' after table declaration",
        this._lookahead?.line
      );
      // Recover by skipping to the next valid statement or closing brace
      this._recoverFromError();
      return {
        type: "Table",
        library: library || "public",
        name,
        alias,
        body: [],
        incomplete: true, // Mark as incomplete for clarity
      };
    }

    this._eat("LBRACE");

    const body = [];
    while (this._lookahead && (this._lookahead?.type as string) !== "RBRACE") {
      // A bare `table` keyword here is always a mistake (no nested tables
      // in this grammar). `ref`, on the other hand, is also a very
      // plausible column name (a reference id) — only treat it as a
      // misplaced statement if it's actually followed by ':', the real
      // `ref : a - b` shape. Otherwise let parseTableElement/
      // parseVariableLine read it as a column named "ref".
      const isMisplacedRef =
        (this._lookahead.type as string) === "REF" &&
        this._tokenizer.peekNextToken()?.type === "COLON";
      if ((this._lookahead.type as string) === "TABLE" || isMisplacedRef) {
        this.pushError(
          `Unexpected ${this._lookahead.type} inside table body`,
          this._lookahead.line
        );
        this._recoverFromError(); // Skip to next valid statement
        return {
          type: "Table",
          library: library || "public",
          name,
          alias,
          body,
          incomplete: true,
        };
      }
      body.push(this.parseTableElement());
    }

    this._eat("RBRACE");
    return {
      type: "Table",
      library: library || "public",
      name,
      alias,
      body,
    };
  }

  private parseTableElement() {
    // NOTE/PERIOD/FREQ are also plausible column names (a free-text note
    // field, a date-range or frequency column). The real table-level
    // `note: '...'` / `period: '...'` / `freq: '...'` shape always has a
    // ':' right after the keyword — only dispatch to the dedicated parser
    // when that's actually the case, otherwise treat it as a column name.
    const next = this._tokenizer.peekNextToken();
    switch (this._lookahead?.type) {
      case "NOTE":
        if (next?.type === "COLON") return this.parseNote();
        return this.parseVariableLine();
      case "PERIOD":
        if (next?.type === "COLON") return this.parsePeriod();
        return this.parseVariableLine();
      case "FREQ":
        if (next?.type === "COLON") return this.parseFreq();
        return this.parseVariableLine();
      case "DEFINITION":
        return this.parseDefinition();
      default:
        return this.parseVariableLine();
    }
  }

  private parseNote() {
    this._eat("NOTE");
    this._eat("COLON");
    const value = this.parseString();
    return { type: "Note", value };
  }

  private parsePeriod() {
    this._eat("PERIOD");
    this._eat("COLON");
    const value = this.parseString();
    return { type: "Period", value };
  }

  private parseFreq() {
    this._eat("FREQ");
    this._eat("COLON");
    const value = this.parseString();
    return { type: "Frequency", value };
  }

  private parseDefinition() {
    const value = this._eat("DEFINITION")?.value;
    return { type: "Definition", value: value?.slice(1).trim() };
  }

  private parseProps() {
    const value = this._eat("PROPS")?.value;
    return { type: "PropsFile", value: value?.slice(1).trim() };
  }

  private parseString() {
    if (this._lookahead?.type === "TRIPLE_QUOTE_STRING") {
      const value = this._eat("TRIPLE_QUOTE_STRING")?.value;
      return value?.slice(3, -3).trim();
    }
    const token = this._eat("STRING");
    return token?.value.slice(1, -1);
  }

  // Tokens that are also acceptable as a user-chosen name (table/column/enum
  // name) even though they're reserved keywords elsewhere in the grammar —
  // disambiguated positionally by the callers (parseTableElement, the table
  // body loop) via a 1-token lookahead for ':' before dispatching here.
  private static readonly NAME_LIKE_KEYWORD_TYPES = [
    "REF",
    "NOTE",
    "PERIOD",
    "FREQ",
  ];

  private isNameLikeToken(type?: string | null): boolean {
    return (
      type === "IDENTIFIER" ||
      type === "STRING" ||
      (!!type && Parser.NAME_LIKE_KEYWORD_TYPES.includes(type))
    );
  }

  private eatName() {
    const type = this._lookahead?.type as string | undefined;
    return this._eat(
      (this.isNameLikeToken(type) ? type : "IDENTIFIER") as (typeof Spec)[0][1]
    );
  }

  private parseQualifiedName() {
    // A name part is usually an IDENTIFIER, but a name containing spaces
    // (e.g. 'test id') is written quoted (STRING), and some names collide
    // with reserved keywords (e.g. a column called 'ref') — eatName()
    // accepts all of these.
    //
    // This reads exactly ONE [table.]name — both call sites (a table's own
    // declared name, and each side of a `ref` statement) only ever need
    // one. An earlier version also opportunistically tried to read a
    // SECOND qualified name here "just in case" — harmless while only
    // plain identifiers could start one, but once reserved words like
    // `ref` became valid names too, it would swallow the `ref` that starts
    // the *next* top-level statement whenever two ref lines were adjacent
    // (an extremely common, totally valid shape — see any of this
    // project's example .rd files). Removed; nothing here ever needed it.
    const parts = [this.eatName()?.value];
    while (this._lookahead?.type === "DOT") {
      this._eat("DOT");
      parts.push(this.eatName()?.value || "");
    }
    return parts.length === 1 ? [null, parts[0]] : [parts[0], parts[1]];
  }

  private parseMultiQualifiedNamef() {
    let allNames = [];
    let parts = [this._eat("IDENTIFIER")?.value];
    while (this._lookahead?.type === "DOT") {
      this._eat("DOT");
      parts.push(this._eat("IDENTIFIER")?.value || "");
    }
    if (parts.length === 1) {
      allNames.push([null, parts[0]]);
    } else {
      allNames.push([parts[0], parts[1]]);
    }

    if (this._lookahead?.type === "IDENTIFIER") {
      let parts2 = [this._eat("IDENTIFIER")?.value];
      if (
        this._lookahead.type !== "IDENTIFIER" &&
        this._lookahead.type === "DOT"
      ) {
        this._eat("DOT");
        parts2.push(this._eat("IDENTIFIER")?.value || "");
      }
      if (parts2.length === 1) {
        allNames.push([null, parts2[0]]);
      } else {
        allNames.push([parts2[0], parts2[1]]);
      }
    }
    return allNames;
  }

  private parseMultiQualifiedName() {
    const allNames: [string | null, string][] = [];

    // Keep looping as long as the next token could start a name.
    while (this.isNameLikeToken(this._lookahead?.type)) {
      const parts: (string | null)[] = [this.eatName()?.value || null];

      // Handle optional `.name`
      if ((this._lookahead?.type as string) === "DOT") {
        this._eat("DOT");
        parts.push(this.eatName()?.value || "");
      }

      // Normalize into tuple [left, right]
      if (parts.length === 1) {
        allNames.push([null, parts[0] as string]);
      } else {
        allNames.push([parts[0] as string, parts[1] as string]);
      }
    }

    return allNames;
  }

  private parseAlias() {
    if (this._lookahead?.type === "AS") {
      this._eat("AS");
      return this.eatName()?.value;
    }
    return null;
  }

  private parseVariableLine() {
    const lineStart = this._lookahead!.line;
    const name = this.eatName()?.value;
    const typeVar = this._eat("IDENTIFIER")?.value;
    const settings = this.parseSettings();

    // Collect unexpected tokens on the same line
    //const errors: string[] = [];
    while (
      this._lookahead &&
      this._lookahead.line === lineStart &&
      this._lookahead.type !== "NEWLINE" &&
      this._lookahead.type !== "RBRACE"
    ) {
      this.pushError(
        `Unexpected token '${this._lookahead.value}' after variable '${name}'`,
        this._lookahead.line
      );
      this._eat(this._lookahead.type);
    }

    return {
      type: "Variable",
      name,
      typeVar,
      settings,
    };
  }

  private parseSettings() {
    if (this._lookahead?.type !== "LBRACKET") {
      return [];
    }

    const lineNumber = this._lookahead.line;
    this._eat("LBRACKET");
    const settings = [];

    while (this._lookahead && (this._lookahead.type as string) !== "RBRACKET") {
      const valueToken = this._eat(["STRING", "IDENTIFIER"]);
      if (valueToken) {
        settings.push(valueToken.value);
      }

      if ((this._lookahead?.type as string) === "COMMA") {
        this._eat("COMMA");
      } else if ((this._lookahead?.type as string) !== "RBRACKET") {
        if (this._lookahead) {
          this.pushError(
            "Expected ',' or ']' after setting value",
            this._lookahead.line
          );
          break;
        }
      }
    }

    if ((this._lookahead?.type as string) === "RBRACKET") {
      this._eat("RBRACKET");
    } else {
      this.pushError(
        "Missing closing ']' for settings",
        lineNumber
      );
    }

    return settings;
  }

  private _eat(tokenType: (typeof Spec)[0][1] | (typeof Spec)[0][1][]) {
    const token = this._lookahead;
    if (!token) {
      //throw new SyntaxError(`Unexpected token: "${tokenType as string}"`);
      const expected = Array.isArray(tokenType)
        ? tokenType.join(" or ")
        : tokenType;
      this.pushError(`Unexpected end of input, expected '${expected || "null"}'.`);
      return null;
    }
    const expectedTypes = Array.isArray(tokenType) ? tokenType : [tokenType];
    if (!expectedTypes.includes(token.type)) {
      const expectedStr = expectedTypes.join(" or ");
      this.pushError(
        `Expected ${expectedStr}, found '${token.type || ""}' ('${token.value}')`,
        token.line
      );
      this._lookahead = this._advance();
      return token;
    }

    this._lookahead = this._advance();
    return token;
  }
}
