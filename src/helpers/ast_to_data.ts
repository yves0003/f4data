import { Parser } from "./Parser";

type AST = ReturnType<Parser["parse"]>;

type DefinitionNode = {
  type: "Definition";
  value: string;
};

type PropsFileNode = {
  type: "PropsFile";
  value: string;
};
type TableNode = {
  type: "Table";
  name: string;
  library?: string;
  body: VariableNode[];
};

export type EnumNode = {
  type: "Enum";
  allEnum: EnumNodeElt[];
};
export type EnumNodeElt = {
  type: "Enum";
  name: string;
  members: MemberNode[];
  table?: string;
};
export type RefNode = {
  type: "Ref";
  left: string;
  relationship: string;
  right: string;
};

type VariableNode = {
  type: "Variable" | "Definition";
  name: string;
  typeVar: string;
  settings: string[];
  value?: string;
};

type MemberNode = {
  key: string;
  description: string;
  note: string;
};

type ASTNodeType =
  | DefinitionNode
  | PropsFileNode
  | EnumNode
  | TableNode
  | VariableNode
  | RefNode
  | { type: string }; // Fallback for other node types

interface OutputVariable {
  _id: string;
  name: string;
  desc: string;
  type: string;
  cle: boolean;
  color: string;
  typeVar: string;
  settings: string[];
  hasMapping: boolean;
}

export interface OutputTable {
  cursorIsIn: boolean;
  position: {
    pos_x: number;
    pos_y: number;
  };
  _id: string;
  name: string;
  description: string;
  variables: OutputVariable[];
  date: string;
  __v: number;
  hideInMap: boolean;
  library: string;
  note: string;
  period: string;
}

// Helper type guards
function isDefinitionNode(node: ASTNodeType): node is DefinitionNode {
  return node.type === "Definition";
}

function isPropsFileNode(node: ASTNodeType): node is PropsFileNode {
  return node.type === "PropsFile";
}

function isTableNode(node: ASTNodeType): node is TableNode {
  return node.type === "Table";
}

function isEnumNode(node: ASTNodeType): node is EnumNode {
  return node.type === "Enum";
}

function isVariableNode(node: ASTNodeType): node is VariableNode {
  return node.type === "Variable";
}

function isRefNode(node: ASTNodeType): node is RefNode {
  return node.type === "Ref";
}

export const ast_to_data = (
  input: AST["body"],
  name = ""
): {
  name: string;
  desc: string;
  tables: OutputTable[];
  mappings: EnumNodeElt[];
  links: RefNode[];
  props: PropsFileNode[];
} => {
  let lastDefinition = "";
  let tableCount = 0;
  const result: OutputTable[] = [];
  const allMapping: EnumNodeElt[] = [];
  const allRef: RefNode[] = [];
  const allProps: PropsFileNode[] = [];

  input.forEach((item) => {
    if (item && isEnumNode(item)) {
      for (let i = 0; i < item.allEnum.length; i++) {
        const elt = item.allEnum[i];
        // A trailing "_" on a table name means "hide from the map" but is
        // stripped from the display name below (rawName.endsWith("_") ? ...).
        // Strip it here too, otherwise this enum's `table` ("foo_") never
        // matches the table's stored name ("foo") and its values silently
        // never render.
        const table =
          elt.table && elt.table.endsWith("_")
            ? elt.table.slice(0, -1)
            : elt.table;
        addUniqueToArr(allMapping, { ...elt, table }, ["name", "table"]);
      }
    }
  });
  input.forEach((item) => {
    if (item && isRefNode(item)) {
      allRef.push(item);
    }
  });
  input.forEach((item) => {
    if (item && isPropsFileNode(item)) {
      allProps.push(item);
    }
  });

  input.forEach((item) => {
    if (!item) {
      return;
    }
    // Use type guards instead of direct type checking
    if (isDefinitionNode(item)) {
      lastDefinition = item.value;
    } else if (isTableNode(item)) {
      // Same normalization as allMapping's `table` above and as `name`
      // below — a trailing "_" is a "hide from map" marker, not part of
      // the table's real name, and must be stripped consistently on every
      // side of this comparison or hasMapping silently goes false/true
      // depending on which raw/stripped form happens to be compared.
      const normalizedTableName = (
        item.name.endsWith("_") ? item.name.slice(0, -1) : item.name
      ) as string;
      const variables = item.body
        .filter(isVariableNode)
        .map((variable, varIndex) => {
          const prevIndexOrig =
            item.body.findIndex((elt) => elt.name === variable.name) - 1;
          const prevElt = item.body[prevIndexOrig];
          let lastDefVar =
            prevElt && prevElt.type === "Definition" ? prevElt.value || "" : "";
          let hasMapping = allMapping.find((e) =>
            e.table
              ? e.name.toLowerCase() === variable.name.toLowerCase() &&
                e.table.toLowerCase() === normalizedTableName.toLowerCase()
              : e.name.toLowerCase() === variable.name.toLowerCase()
          )
            ? true
            : false;
          return {
            _id: `${tableCount}-${varIndex}`,
            name: variable.name,
            desc: lastDefVar,
            type: variable.typeVar,
            cle: variable.settings.includes("pk"),
            color: "lightgrey",
            typeVar: variable.typeVar,
            settings: variable.settings,
            hasMapping: hasMapping,
          };
        });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const bodyArr = item.body as any[];
      const note = bodyArr.find((e) => e.type === "Note")?.value ?? "";
      const period = bodyArr.find((e) => e.type === "Period")?.value ?? "";
      const library = String(item.library ?? "public");

      const newTable: OutputTable = {
        cursorIsIn: false,
        position: { pos_x: 0, pos_y: 0 },
        _id: String(tableCount),
        name: normalizedTableName as string,
        description: lastDefinition,
        variables,
        date: new Date().toISOString().split("T")[0],
        hideInMap: item.name.endsWith("_"),
        __v: 0,
        library,
        note,
        period,
      };

      result.push(newTable);
      lastDefinition = "";
      tableCount++;
    }
  });
  // "desc" then an optional space then ':' then the rest — so "desc: x",
  // "desc : x" and "desc:x" all extract just "x". A fixed slice(5) (assuming
  // "desc:" glued with no space) would leave the ':' whenever the author
  // put a space before it.
  const descFile =
    allProps
      .find((props) => props.value.startsWith("desc"))
      ?.value.match(/^desc\s*:\s*(.*)$/)?.[1]
      .trim() || "";

  return {
    name,
    desc: descFile,
    tables: result,
    mappings: allMapping,
    links: allRef,
    props: allProps,
  };
};

export function addUniqueToArr<T>(arr: T[], obj: T, keys: (keyof T)[]) {
  const exists = arr.some((item) => keys.every((k) => item[k] === obj[k]));
  if (!exists) {
    arr.push(obj);
  }
}
