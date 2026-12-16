// Dry run of the start-time token move (AGENT-1311): which store this home uses, and the account ids whose token file would move
// into the keychain. Writes nothing, reads no token. Usage: bun scripts/account-keychain-check.ts
import "../src/runtime"; // registers the flat account kind (accounts/<id>)
import { accountStore, moveTokenFiles } from "../src/runtime/accountStore";

const s = accountStore(), r = moveTokenFiles({ to: s, dryRun: true });
console.log(`store: ${s.where}`);
console.log(s.where === "file" ? "nothing moves: this home keeps token files" : `would move: ${r.wouldMove.join(", ") || "none"}`);
