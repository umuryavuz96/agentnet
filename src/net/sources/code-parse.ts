// One plain parser for every language: tree-sitter grammars read the text, no compiler, no language server.
// A language is one entry in LANGS (grammar file + which node types declare things); the walker never names a language.
import { existsSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { Language, Parser, type Node } from "web-tree-sitter";

export interface Decl { key: string; name: string; kind: string; line: number; endLine: number; parent: string | null }
export interface NameRef { from: string; to: string; line: number; /** the name follows a dot (x.name): only such a name can land on a method */ member?: boolean }
export interface CodeFile { file: string; lang: string; decls: Decl[]; refs: NameRef[] }

interface Lang {
  id: string;
  grammar: string;                              // file in tree-sitter-wasms/out
  exts: string[];
  types: Record<string, string>;                // node type -> kind (a type-like declaration)
  funcs: string[];                              // node types that declare a function or method
  valueFuncs: string[];                         // node types that make a named variable's value a function
  idents: string[];                             // leaf node types that name something
  exported?: string;                            // the node type that exports a statement: an exported module value is a node
  labels: Record<string, string | null>;        // parent type -> its label field (null: every child): a label is not a reference
  members: Record<string, string | null>;       // parent type -> the field that names a member after a dot (null: every child)
}

const LANGS: Lang[] = [
  {
    id: "typescript", grammar: "tree-sitter-typescript.wasm", exts: [".ts", ".mts", ".cts"],
    types: { class_declaration: "class", abstract_class_declaration: "class", interface_declaration: "interface", enum_declaration: "enum", type_alias_declaration: "type" },
    funcs: ["function_declaration", "method_definition", "generator_function_declaration"],
    valueFuncs: ["arrow_function", "function_expression"],
    idents: ["identifier", "type_identifier", "property_identifier", "shorthand_property_identifier"],
    exported: "export_statement",
    labels: { pair: "key" },
    members: { member_expression: "property" },
  },
  {
    id: "tsx", grammar: "tree-sitter-tsx.wasm", exts: [".tsx"],
    types: { class_declaration: "class", abstract_class_declaration: "class", interface_declaration: "interface", enum_declaration: "enum", type_alias_declaration: "type" },
    funcs: ["function_declaration", "method_definition", "generator_function_declaration"],
    valueFuncs: ["arrow_function", "function_expression"],
    idents: ["identifier", "type_identifier", "property_identifier", "shorthand_property_identifier"],
    exported: "export_statement",
    labels: { pair: "key" },
    members: { member_expression: "property" },
  },
  {
    id: "swift", grammar: "tree-sitter-swift.wasm", exts: [".swift"],
    // a class_declaration also covers struct, enum, actor and extension: the keyword child tells which
    types: { class_declaration: "class", protocol_declaration: "protocol" },
    funcs: ["function_declaration", "protocol_function_declaration"],
    valueFuncs: [],
    idents: ["simple_identifier", "type_identifier"],
    labels: { value_argument_label: null },
    members: { navigation_suffix: null },
  },
];

const TYPE_KEYWORDS = new Set(["struct", "enum", "actor", "extension", "class"]);

function wasmDir(): string {
  let dir = import.meta.dir;
  for (let i = 0; i < 8; i++, dir = dirname(dir)) {
    const p = join(dir, "node_modules", "tree-sitter-wasms", "out");
    if (existsSync(p)) return p;
  }
  throw new Error("tree-sitter-wasms not installed");
}

let ready: Promise<void> | null = null;
const langs = new Map<string, Promise<Language>>();
const init = () => (ready ??= Parser.init());
const langFor = (l: Lang) => {
  let p = langs.get(l.id);
  if (!p) langs.set(l.id, (p = init().then(() => Language.load(join(wasmDir(), l.grammar)))));
  return p;
};

export const codeExts = (): string[] => LANGS.flatMap((l) => l.exts);

function nameOf(n: Node): string | null {
  const f = n.childForFieldName("name");
  if (f) {
    if (f.type === "user_type") return f.descendantsOfType("type_identifier")[0]?.text ?? null;
    return f.text;
  }
  const c = n.namedChildren.find((x) => x && (x.type === "type_identifier" || x.type === "simple_identifier" || x.type === "identifier"));
  return c ? c.text : null;
}

export async function parseCode(file: string, text: string): Promise<CodeFile | null> {
  const lang = LANGS.find((l) => l.exts.includes(extname(file).toLowerCase()));
  if (!lang) return null;
  const language = await langFor(lang);
  const parser = new Parser();
  parser.setLanguage(language);
  const tree = parser.parse(text);
  if (!tree) return null;
  const decls: Decl[] = [];
  const refs: NameRef[] = [];
  const seen = new Set<string>();
  const idents = new Set(lang.idents);
  const types = lang.types;

  const addRef = (from: string | null, n: Node) => {
    if (!from) return;
    const member = inField(n, lang.members);
    const k = `${from}\0${n.text}\0${member}`;
    if (seen.has(k)) return;
    seen.add(k);
    refs.push({ from, to: n.text, line: n.startPosition.row + 1, ...(member ? { member } : {}) });
  };
  const declare = (n: Node, name: string, kind: string, parent: Decl | null): Decl => {
    const d: Decl = { key: parent ? `${parent.key}.${name}` : name, name, kind, line: n.startPosition.row + 1, endLine: n.endPosition.row + 1, parent: parent?.key ?? null };
    decls.push(d);
    return d;
  };
  /** True when n sits in its parent's field named by the table (null: any child of that parent type). */
  function inField(n: Node, table: Record<string, string | null>): boolean {
    const p = n.parent;
    if (!p || !(p.type in table)) return false;
    const field = table[p.type];
    return field === null || p.childForFieldName(field!)?.id === n.id;
  }
  const isLabel = (n: Node) => inField(n, lang.labels);
  // owner: the innermost declaration; fn: true while inside a function body (nested functions are not nodes)
  const walk = (n: Node, owner: Decl | null, inFn: boolean, skip: Node | null) => {
    if (idents.has(n.type)) { if ((!skip || n.id !== skip.id) && !isLabel(n)) addRef(owner?.key ?? null, n); return; }
    let nextOwner = owner, nextFn = inFn, nameNode: Node | null = null;
    if (types[n.type]) {
      const name = nameOf(n);
      if (name) {
        let kind = types[n.type]!;
        const kw = n.child(0);
        if (kw && TYPE_KEYWORDS.has(kw.type)) kind = kw.type;
        nextOwner = declare(n, name, kind, owner);
        nameNode = n.childForFieldName("name");
      }
    } else if (lang.funcs.includes(n.type) && !inFn) {
      const name = nameOf(n);
      if (name) {
        nextOwner = declare(n, name, owner && owner.kind !== "function" && owner.kind !== "method" ? "method" : "function", owner);
        nextFn = true;
        nameNode = n.childForFieldName("name");
      }
    } else if (n.type === "variable_declarator" && !inFn) {
      const v = n.childForFieldName("value");
      const id = n.childForFieldName("name");
      if (v && id && lang.valueFuncs.includes(v.type) && id.type === "identifier") {
        nextOwner = declare(n, id.text, "function", owner);
        nextFn = true;
        nameNode = id;
      } else if (v && id && id.type === "identifier" && !owner && lang.exported && n.parent?.parent?.type === lang.exported) {
        nextOwner = declare(n, id.text, "value", owner); // a store or table other modules read
        nameNode = id;
      }
    }
    for (const c of n.namedChildren) if (c) walk(c, nextOwner, nextFn, nameNode ?? skip);
  };
  walk(tree.rootNode, null, false, null);
  parser.delete();
  return { file, lang: lang.id, decls, refs };
}
