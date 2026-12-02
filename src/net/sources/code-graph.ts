// Parsed files to a graph: top-level types and functions are nodes, the names they reference are edges.
// Methods fold into their type; a call to a method name only one type declares lands on that type.
import type { CodeFile, Decl } from "./code-parse";
import type { GEdge, GNode, FullGraph } from "../works/graph";

const top = (key: string) => key.split(".")[0]!;
const groupOf = (file: string) => (file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ".");
const MAX_NAMES = 6;

export function buildGraph(files: CodeFile[], version: string): FullGraph {
  const nodes: GNode[] = [];
  const byKey = new Map<string, GNode>();               // `${file}::${top key}`
  const methodOwners = new Map<string, Set<GNode>>();   // method name -> types that declare it
  for (const f of files) {
    for (const d of f.decls) {
      if (d.parent !== null) continue;
      // an extension of a type is its own node (it can sit in another file); it links to the type it extends
      const id = d.kind === "extension" ? `${f.file}::${d.key}#${d.line}` : `${f.file}::${d.key}`;
      const n: GNode = { id, name: d.name, kind: d.kind, file: f.file, line: d.line, endLine: d.endLine, group: groupOf(f.file) };
      nodes.push(n);
      if (d.kind !== "extension") byKey.set(`${f.file}::${d.key}`, n);
    }
    for (const d of f.decls) {
      if (d.parent === null || d.kind !== "method") continue;
      const owner = byKey.get(`${f.file}::${top(d.key)}`);
      if (owner) (methodOwners.get(d.name) ?? methodOwners.set(d.name, new Set()).get(d.name)!).add(owner);
    }
  }
  const named = new Map<string, GNode[]>();
  for (const n of nodes) if (n.kind !== "extension") (named.get(n.name) ?? named.set(n.name, []).get(n.name)!).push(n);

  // a name resolves when exactly one node has it, or one in the same file; else, after a dot (x.name), when exactly one
  // type declares a method of that name. A bare name (a parameter, a local) never lands on a method.
  const resolve = (name: string, file: string, member: boolean): GNode | null => {
    const hit = named.get(name);
    if (hit) return hit.length === 1 ? hit[0]! : hit.find((x) => x.file === file) ?? null;
    if (!member) return null;
    const own = methodOwners.get(name);
    return own && own.size === 1 ? [...own][0]! : null;
  };

  const edges = new Map<string, GEdge>();
  const add = (from: GNode, to: GNode, line: number, kind: string, name: string) => {
    if (from.id === to.id) return;
    const id = `${from.id}>${to.id}`;
    const e = edges.get(id);
    if (!e) { edges.set(id, { id, from: from.id, to: to.id, kind, label: `${from.name}>${to.name}`, line, count: 1, names: [name] }); return; }
    e.count = (e.count ?? 0) + 1;
    e.line = Math.min(e.line ?? line, line);
    if (!e.names!.includes(name) && e.names!.length < MAX_NAMES) e.names!.push(name);
  };
  for (const f of files) {
    const decl = new Map<string, Decl>(f.decls.map((d) => [d.key, d]));
    const extsHere = nodes.filter((n) => n.file === f.file && n.kind === "extension");
    for (const r of f.refs) {
      const d = decl.get(r.from);
      if (!d) continue;
      const from = byKey.get(`${f.file}::${top(r.from)}`) ?? extsHere.find((n) => n.line! <= d.line && n.endLine! >= d.endLine);
      const to = resolve(r.to, f.file, r.member === true);
      if (from && to) add(from, to, r.line, "uses", r.to);
    }
    for (const n of extsHere) {
      const t = named.get(n.name)?.find((x) => x.kind !== "function");
      if (t) add(n, t, n.line!, "extends", n.name);
    }
  }
  const order = (a: GEdge, b: GEdge) => a.from.localeCompare(b.from) || a.line! - b.line! || a.to.localeCompare(b.to);
  return { version, nodes, edges: [...edges.values()].sort(order) };
}
