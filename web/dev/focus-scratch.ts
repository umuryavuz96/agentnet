// DEV ONLY: FocusView with fixed content for shots. ?f=md|ts|html|svg|empty|tags
import { createApp, h } from "vue";
import "../src/ui/tokens.css";
import "../src/next/tokens.css";
import FocusView from "../src/components/chat/FocusView.vue";
const f = new URLSearchParams(location.search).get("f") ?? "md";
const md = "# Script v3\n\nSome **bold** text, a [link](https://example.com), and `code`.\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst x = 1;\n```\n\n<script>alert(1)</script>\n\n" + Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1} of a long file.`).join("\n\n");
const C: Record<string, [string, string]> = { svg: ["a.svg", "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 300'><circle cx='200' cy='150' r='120' fill='#e33'/><path d='M20 20L380 280' stroke='#000' stroke-width='6'/></svg>"], empty: ["e.html", "<html><head><title>x</title></head><body></body></html>"], tags: ["t.md", "# Tags\n\nUse `<style>` and `<b>` here, then more text after.\n\n## Next heading\n\n```html\n<div class=\"a-very-long-line-that-scrolls-sideways\">" + "x".repeat(300) + "</div>\n```\n\n## Last heading\n"], md: ["docs/SCRIPT-v3-draft2.md", md], ts: ["src/a.ts", "const a = 1;\n// hi\nexport default a;\n"], html: ["docs/p.html", "<h1 style='font-family:sans-serif'>Hello</h1><script>parent.document.title='pwned'</script>"] };
document.documentElement.dataset.theme = "dark";
createApp({ render: () => h(FocusView, { path: C[f]![0], content: C[f]![1], onClose: () => {} }) }).mount("#app");
