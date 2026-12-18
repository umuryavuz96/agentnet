// Who is behind a sign-in, so that one account is not added twice. A mark made from the name and the organisation the CLI gives, with a salt of this
// process: good only to compare two sign-ins now. It is never stored, logged or sent to the page. Null: the CLI does not say who it is.
import { createHash, randomBytes } from "node:crypto";
const SALT = randomBytes(32);
/** `person` (an e-mail or a user id) is needed; `org` keeps two organisations of one person apart. */
export const whoMark = (person: unknown, org?: unknown): string | null =>
  typeof person === "string" && person.trim() ? createHash("sha256").update(SALT).update(JSON.stringify([person.trim().toLowerCase(), typeof org === "string" ? org.trim().toLowerCase() : ""])).digest("hex") : null;
/** The first other account with this mark; null: none, or the mark is not known. */
export const sameAs = (id: string, who: string | null | undefined, all: Iterable<readonly [string, string | null | undefined]>): string | null => {
  if (who) for (const [other, w] of all) if (other !== id && w === who) return other;
  return null;
};
/** The words of a refused sign-in. */
export const alreadyAdded = (other: string): string => `This account is already added as "${other}". To add another one, sign in with a different account.`;
