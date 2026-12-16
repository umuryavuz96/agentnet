# Provider plans (router plan table)

Data behind `plans` in config/model-routing.json (src/net/planRoom.ts). Unit: 1 = one Codex Plus week. Measured and published values as of 15 Dec 2026; marked values are assumptions until measured.

| Provider | Plan | week | five_hour | Basis |
|---|---|---|---|---|
| codex | plus, business | 1 | 0.16 | unit; 5h ≈ 1/6.3 week (community, wokey.ai/codex-usage-limits) |
| codex | pro / pro 5x / pro 20x | 5 / 5 / 20 | weekly only | developers.openai.com/codex/pricing (5x or 20x Plus) |
| codex | free / go | 0.2 / 0.4 | 0.16 | assumed, no public numbers |
| claude-code | pro | 3 | 0.16 (assumed) | 2.9x-3.7x Codex Plus (SemiAnalysis; wokey.ai via auto.sh) |
| claude-code | max | 15 | 0.16 (assumed) | 5x Pro (support.claude.com 11049741) |
| claude-code | ultra / max 20x | 30 | weekly only | 10x Pro weekly (thenewstack.io/claude-ultra-session-limit) |
| claude-code | team / team premium | 3.75 / 18.75 | 0.16 | 1.25x / 6.25x Pro (third-party guides) |
| claude-code | free | 0.6 | 0.16 | Pro is at least 5x Free |
| antigravity | free / pro / ultra | 0.3 / 1 / 5 | 0.16 | assumed: no community numbers; Ultra 5x Pro (blog.google) |
