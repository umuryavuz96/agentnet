// The public catalog (docs/api.md "Public catalog"): one list per kind at one address. The page imports these types.

/** The kinds that agentnet reads. Teams come later as one more entry of KINDS (catalog.ts). */
export type CatalogKind = "services" | "identities";
/** `icon`: a Lucide name from the list; the page draws its own when it does not know it. */
export interface Category { id: string; label: string; icon?: string }

/** How a service signs in. `key`: the owner pastes an API key once; the gateway sends it as `header: prefix + key`. */
export type ServiceAuth = "oauth" | "oauth-client" | "key" | "none";
/** For `key`: the maker's page where the owner makes a key, and how the key is sent. */
export interface KeyUse { help?: string; header: string; prefix: string }
/** One service of services.json, with only the fields of the contract that have the right form. */
export interface ServiceCard {
  id: string; label: string; about: string; category: string; maker: string; home?: string; url: string; auth: ServiceAuth;
  clientHelp?: string; key?: KeyUse; scopes?: { read?: string[]; all?: string[] }; words: string[];
  /** agentnet has its logo: GET /v1/panel/catalog/services/logos/<id>.svg */
  logo: boolean;
  /** agentnet has the maker's own icon in its own colours: the file name `<id>.svg` or `<id>.png` of
   *  GET /v1/panel/catalog/services/icons/<file>. It wins over `logo`. */
  icon?: string;
  color?: string; checked?: string;
}
/** One identity of identities.json. Its text is at identities/<id>.md and must have this `sha256`. */
export interface IdentityCard {
  id: string; label: string; about: string; category: string; words: string[]; sha256: string; license: string; source: string; author: string; checked?: string;
}
export interface CardOf { services: ServiceCard; identities: IdentityCard }

/** A hand-picked entry of curated.json, with one line why. The page calls it a pick: nobody measured it. */
export interface CuratedPick { id: string; why: string }
/** A thing to get done ("Answer my mail") or a starter set: entries of the same kind, in the list's order. */
export interface Shelf { id: string; label: string; about: string; items: string[] }
/** One kind's part of curated.json, with only ids that the list of that kind has. */
export interface Curated { picks: CuratedPick[]; uses: Shelf[]; sets: Shelf[]; goesWith: Record<string, string[]> }

/** The answer of GET /v1/panel/catalog/{kind}. */
export interface CatalogView<K extends CatalogKind = CatalogKind> {
  kind: K; categories: Category[]; items: CardOf[K][];
  /** the `updated` day of the list, as the list says it */
  updated: string | null;
  /** epoch ms of the copy, null without one */
  fetched: number | null;
  /** `network`: read now; `copy`: the copy on disk; `none`: no copy and no network */
  source: "network" | "copy" | "none";
  /** why the last read failed, our own words; null when it did not fail */
  error: string | null;
  /** how many entries were left out as bad */
  dropped: number;
  /** picks, uses, starter sets and what goes well together (curated.json); null without the file or this kind's part */
  curated: Curated | null;
}
