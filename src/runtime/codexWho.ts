// Who a Codex home is signed in as: the person in the id token of its auth.json plus the ChatGPT account. A team has one account id for all its
// people, so the account id alone is not enough. The token is only decoded here: never checked, stored, logged or returned.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { whoMark } from "./accountWho";
export function homeWho(home: string): string | null {
  try {
    const t = JSON.parse(readFileSync(join(home, "auth.json"), "utf8"))?.tokens, body = String(t?.id_token ?? "").split(".")[1];
    if (!body) return null;
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { sub?: unknown; email?: unknown };
    return whoMark(claims.sub ?? claims.email, t.account_id);
  } catch { return null; }
}
