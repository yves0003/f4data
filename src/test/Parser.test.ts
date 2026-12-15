import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { Parser } from "../helpers/Parser";

function parse(src: string) {
  return new Parser().parse(src);
}

describe("Parser — tables", () => {
  test("parses a minimal table", () => {
    const { body, errors } = parse(`table t {\n\tid integer\n}`);
    assert.deepEqual(errors, []);
    assert.deepEqual(body, [
      {
        type: "Table",
        library: "public",
        name: "t",
        alias: null,
        body: [{ type: "Variable", name: "id", typeVar: "integer", settings: [] }],
      },
    ]);
  });

  test("parses a qualified table name (library.name) with an alias", () => {
    const { body, errors } = parse(`table lib.name as al {\n\tid integer\n}`);
    assert.deepEqual(errors, []);
    const [table] = body as any[];
    assert.equal(table.library, "lib");
    assert.equal(table.name, "name");
    assert.equal(table.alias, "al");
  });

  test("keeps the surrounding quotes on a quoted column name", () => {
    // Current behavior: unlike parseString()/parseEnumKey(), eatName() does
    // not strip the quotes off a STRING token used as a name.
    const { body } = parse(`table t {\n\t'test id' integer\n}`);
    const [table] = body as any[];
    assert.equal(table.body[0].name, "'test id'");
  });

  test("parses bracketed settings, keeping quotes on quoted values", () => {
    const { body } = parse(`table t {\n\tid integer [pk, "unique"]\n}`);
    const [table] = body as any[];
    assert.deepEqual(table.body[0].settings, ["pk", '"unique"']);
  });

  test("note/period/freq keywords followed by ':' are table-level fields, not columns", () => {
    const { body } = parse(`table t {\n\tid integer\n\tperiod: 'YYYY'\n\tnote: 'hello'\n}`);
    const [table] = body as any[];
    assert.deepEqual(table.body[1], { type: "Period", value: "YYYY" });
    assert.deepEqual(table.body[2], { type: "Note", value: "hello" });
  });

  test("note/period are read as plain column names when not followed by ':'", () => {
    const { body } = parse(`table t {\n\tnote varchar\n\tperiod varchar\n}`);
    const [table] = body as any[];
    assert.equal(table.body[0].type, "Variable");
    assert.equal(table.body[0].name, "note");
    assert.equal(table.body[1].name, "period");
  });

  test("parses a triple-quoted multi-line note", () => {
    const { body } = parse(`table t {\n\tid integer\n\tnote: '''line1\nline2'''\n}`);
    const [table] = body as any[];
    assert.deepEqual(table.body[1], { type: "Note", value: "line1\nline2" });
  });

  test("a table missing '{' is reported as incomplete, with an error, and parsing continues", () => {
    const { body, errors } = parse(`table broken\ntable ok {\n\tid integer\n}`);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /Missing '\{'/);
    const [broken, ok] = body as any[];
    assert.equal(broken.incomplete, true);
    assert.deepEqual(broken.body, []);
    // The parser must recover and still pick up the next table.
    assert.equal(ok.name, "ok");
    assert.equal(ok.incomplete, undefined);
  });
});

describe("Parser — ref (relationships)", () => {
  for (const op of [">", "-", "<>"]) {
    test(`parses the '${op}' relationship operator`, () => {
      const { body, errors } = parse(`ref : a.b ${op} c.d`);
      assert.deepEqual(errors, []);
      assert.deepEqual(body, [{ type: "Ref", left: "a.b", relationship: op, right: "c.d" }]);
    });
  }

  test("keeps a quoted name on either side of a ref", () => {
    const { body } = parse(`ref : a.b <> c.'test id'`);
    assert.equal((body[0] as any).right, "c.'test id'");
  });
});

describe("Parser — enum", () => {
  test("parses a simple table.column enum", () => {
    const { body, errors } = parse(`enum t.col {\nred : test\n}`);
    assert.deepEqual(errors, []);
    assert.deepEqual(body, [
      {
        type: "Enum",
        allEnum: [
          {
            type: "Enum",
            table: "t",
            name: "col",
            members: [{ key: "red", description: "test", note: "" }],
          },
        ],
      },
    ]);
  });

  test("an enum declared with no table prefix defaults to table 'Global'", () => {
    const { body } = parse(`enum libnames {\n\ttest: '/sas_dir/test' [note: 'n']\n}`);
    const [node] = body as any[];
    assert.equal(node.allEnum[0].table, "Global");
    assert.deepEqual(node.allEnum[0].members[0], {
      key: "test",
      description: "/sas_dir/test",
      note: "n",
    });
  });

  test("a single body shared across several table.column names is duplicated onto each", () => {
    const { body } = parse(`enum a.b c.d e {\nx : desc [note: "n"]\n}`);
    const [node] = body as any[];
    assert.equal(node.allEnum.length, 3);
    assert.deepEqual(
      node.allEnum.map((e: any) => [e.table, e.name]),
      [
        ["a", "b"],
        ["c", "d"],
        ["Global", "e"],
      ],
    );
    // Same members array content on every name sharing the body.
    for (const e of node.allEnum) {
      assert.deepEqual(e.members, [{ key: "x", description: "desc", note: "n" }]);
    }
  });

  test("a reserved keyword can be used as an enum member key, and a quoted key keeps its spaces", () => {
    const { body, errors } = parse(
      `enum t.col {\nref: test\ntable: test\n'failure error' : status when error occurs\n}`,
    );
    assert.deepEqual(errors, []);
    const members = (body[0] as any).allEnum[0].members;
    assert.deepEqual(members, [
      { key: "ref", description: "test", note: "" },
      { key: "table", description: "test", note: "" },
      { key: "failure error", description: "status when error occurs", note: "" },
    ]);
  });

  test("a table/column missing '{' after the enum name is reported as incomplete", () => {
    const { body, errors } = parse(`enum t.col\ntable ok {\n\tid integer\n}`);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /Expected '\{'/);
    assert.equal((body[0] as any).incomplete, true);
  });
});

describe("Parser — error recovery", () => {
  test("a stray closing brace at the top level is consumed instead of looping forever", () => {
    const { body, errors } = parse(`}\ntable ok {\n\tid integer\n}`);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /RBRACE/);
    // body[0] is the null returned for the stray '}' itself.
    assert.equal(body[0], null);
    assert.equal((body[1] as any).name, "ok");
  });

  test("an unrecognized line is reported and skipped, parsing resumes after it", () => {
    const { body, errors } = parse(`garbage line here\ntable ok {\n\tid integer\n}`);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /Unexpected token/);
    assert.equal((body[1] as any).name, "ok");
  });
});
