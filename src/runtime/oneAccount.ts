// An adapter that reads one account (one usage file or one kept CLI reading) must not give that reading for another account id:
// the router would think the second account has room it may not have. A caller that catches the throw marks the account "no reading".
import { DEFAULT_ACCOUNT } from "../core/layout";

export function onlyDefaultAccount(id: string | undefined): void {
  if (id !== undefined && id !== DEFAULT_ACCOUNT) throw new Error(`this adapter reads one account only, not "${id}"`);
}
