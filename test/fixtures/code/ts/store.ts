export interface Row { id: number }
export class Store {
  rows: Row[] = [];
  add(r: Row) { this.rows.push(r); return new Cache().touch(r); }
}
export class Cache {
  touch(r: Row) { return r.id; }
}
export function build(): Store { return new Store(); }
export const run = () => build().add({ id: 1 });
