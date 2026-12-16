/** The app server sends native command items even when the rollout wraps them in exec. */
export function commandTitle(command: string): string {
  const skill = /(?:^|[;&|]\s*|\n\s*)(?:cat|head|tail|sed|less|more|bat|rg|grep)\s+[^;&|\n]*?\bskills\/([^/\s]+)\/SKILL\.md\b/.exec(command.trim());
  return skill ? `skill: ${skill[1]}` : command.replace(/\s+/g, " ").trim();
}

interface Call { tool: string; title: string; inp: string }

/** Parse source, never run it. Load the JS parser exposed by our existing Vue dependency only for code-mode calls. */
export function execCalls(source: string): Call[] {
  if (!source.includes("tools")) return [];
  const calls: Call[] = [];
  try {
    const { babelParse, walk } = require("vue/compiler-sfc") as typeof import("vue/compiler-sfc");
    const ast = babelParse(source, { sourceType: "module" });
    walk(ast.program, {
      enter(node: Record<string, any>) {
        if (node.type !== "CallExpression") return;
        const c = node.callee;
        if (c.type !== "MemberExpression" || c.object.name !== "tools") return;
        const name = c.computed ? c.property.value : c.property.name;
        if (typeof name !== "string") return;
        const tool = name.replace(/^mcp__(.+?)__(.+)$/, "$1.$2");
        const arg = node.arguments[0];
        let inp = arg ? source.slice(arg.start, arg.end) : "";
        let title = tool;
        if (tool === "exec_command" && arg?.type === "ObjectExpression") {
          const cmd = arg.properties.find((p: any) => (p.key?.name ?? p.key?.value) === "cmd")?.value;
          if (cmd?.type === "StringLiteral") inp = cmd.value;
          else if (cmd?.type === "TemplateLiteral") inp = cmd.expressions.length ? source.slice(cmd.start + 1, cmd.end - 1) : cmd.quasis[0].value.cooked;
          if (cmd?.type === "StringLiteral" || cmd?.type === "TemplateLiteral") title = commandTitle(inp) || tool;
        }
        calls.push({ tool, title, inp });
      },
    });
  } catch { return []; } // incomplete rollout or unsupported syntax: keep the original step
  return calls;
}
