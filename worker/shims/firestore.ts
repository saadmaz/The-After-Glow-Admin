/**
 * The slice of firebase-admin/firestore that functions/src uses, implemented over the Firestore REST API.
 * Lets the existing admin actions run unchanged inside a Cloudflare Worker on the free Firebase plan.
 */
import { GoogleError, firestoreBase, firestoreRoot, gfetch } from "../google";

// ── value types ──────────────────────────────────────────────────────────────
export class Timestamp {
  constructor(readonly seconds: number, readonly nanoseconds: number) {}
  static now() { return Timestamp.fromMillis(Date.now()); }
  static fromMillis(ms: number) { const s = Math.floor(ms / 1000); return new Timestamp(s, (ms - s * 1000) * 1e6); }
  static fromDate(d: Date) { return Timestamp.fromMillis(d.getTime()); }
  toMillis() { return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6); }
  toDate() { return new Date(this.toMillis()); }
  isEqual(o: Timestamp) { return o.seconds === this.seconds && o.nanoseconds === this.nanoseconds; }
}

class Sentinel {
  constructor(readonly kind: "serverTimestamp" | "increment", readonly n = 0) {}
}
export const FieldValue = {
  serverTimestamp: () => new Sentinel("serverTimestamp"),
  increment: (n: number) => new Sentinel("increment", n),
};

const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && Object.getPrototypeOf(v) === Object.prototype;

const SIMPLE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const seg = (s: string) => (SIMPLE.test(s) ? s : "`" + s.replace(/\\/g, "\\\\").replace(/`/g, "\\`") + "`");
const fp = (path: string[]) => path.map(seg).join(".");

function encode(v: unknown, path: string[], transforms: any[]): any {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "string") return { stringValue: v };
  if (v instanceof Timestamp) return { timestampValue: v.toDate().toISOString() };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (v instanceof DocRef) return { referenceValue: `${firestoreRoot()}/${v.path}` };
  if (Array.isArray(v)) return { arrayValue: { values: v.map((x) => encode(x, path, transforms)) } };
  if (typeof v === "object") return { mapValue: { fields: encodeFields(v as Record<string, unknown>, path, transforms) } };
  throw new Error(`Unsupported Firestore value: ${typeof v}`);
}

function encodeFields(obj: Record<string, unknown>, path: string[], transforms: any[]) {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    if (v instanceof Sentinel) {
      transforms.push(v.kind === "serverTimestamp"
        ? { fieldPath: fp([...path, k]), setToServerValue: "REQUEST_TIME" }
        : { fieldPath: fp([...path, k]), increment: Number.isInteger(v.n) ? { integerValue: String(v.n) } : { doubleValue: v.n } });
      continue;
    }
    fields[k] = encode(v, [...path, k], transforms);
  }
  return fields;
}

function decode(v: any): any {
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("stringValue" in v) return v.stringValue;
  if ("timestampValue" in v) return Timestamp.fromMillis(Date.parse(v.timestampValue));
  if ("referenceValue" in v) return String(v.referenceValue).replace(`${firestoreRoot()}/`, "");
  if ("arrayValue" in v) return (v.arrayValue.values ?? []).map(decode);
  if ("mapValue" in v) return decodeFields(v.mapValue.fields ?? {});
  if ("bytesValue" in v) return v.bytesValue;
  return null;
}
const decodeFields = (f: Record<string, any>) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, decode(v)]));

/** Leaf field paths of a merge: nested maps merge key by key, everything else replaces. */
function mergeMask(obj: Record<string, unknown>, path: string[], out: string[]) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v instanceof Sentinel) continue;
    if (isPlain(v) && Object.keys(v).length > 0) mergeMask(v, [...path, k], out);
    else out.push(fp([...path, k]));
  }
}

type SetOptions = { merge?: boolean };
type Mode = "set" | "update" | "create";

function buildWrite(ref: DocRef, mode: Mode, data: Record<string, unknown>, opts: SetOptions = {}) {
  const name = `${firestoreRoot()}/${ref.path}`;
  const transforms: any[] = [];
  if (mode === "update") {
    // Top-level keys are (dotted) field paths; values replace whatever is at that path.
    const mask: string[] = [];
    const fields: Record<string, any> = {};
    for (const [key, v] of Object.entries(data)) {
      if (v === undefined) continue;
      const path = key.split(".");
      mask.push(fp(path));
      if (v instanceof Sentinel) {
        mask.pop();
        transforms.push(v.kind === "serverTimestamp"
          ? { fieldPath: fp(path), setToServerValue: "REQUEST_TIME" }
          : { fieldPath: fp(path), increment: Number.isInteger(v.n) ? { integerValue: String(v.n) } : { doubleValue: v.n } });
        continue;
      }
      let cur = fields;
      path.slice(0, -1).forEach((p) => {
        cur[p] ??= { mapValue: { fields: {} } };
        cur = cur[p].mapValue.fields;
      });
      cur[path[path.length - 1]!] = encode(v, path, transforms);
    }
    return { update: { name, fields }, updateMask: { fieldPaths: mask }, ...(transforms.length ? { updateTransforms: transforms } : {}), currentDocument: { exists: true } };
  }
  const fields = encodeFields(data, [], transforms);
  const w: any = { update: { name, fields }, ...(transforms.length ? { updateTransforms: transforms } : {}) };
  if (mode === "create") w.currentDocument = { exists: false };
  if (opts.merge) {
    const mask: string[] = [];
    mergeMask(data, [], mask);
    w.updateMask = { fieldPaths: mask };
  }
  return w;
}

// ── snapshots and references ─────────────────────────────────────────────────
const pathOf = (name: string) => name.replace(`${firestoreRoot()}/`, "");
const AUTO = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const autoId = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => AUTO[b % AUTO.length]).join("");

export class DocumentSnapshot {
  constructor(readonly ref: DocRef, private readonly raw: Record<string, any> | null) {}
  get id() { return this.ref.id; }
  get exists() { return this.raw !== null; }
  data() { return this.raw ? decodeFields(this.raw) : undefined; }
  get(field: string) {
    let cur: any = this.data();
    for (const p of field.split(".")) cur = cur == null ? undefined : cur[p];
    return cur;
  }
}

export class QuerySnapshot {
  constructor(readonly docs: DocumentSnapshot[]) {}
  get empty() { return this.docs.length === 0; }
  get size() { return this.docs.length; }
  forEach(fn: (d: DocumentSnapshot) => void) { this.docs.forEach(fn); }
}

const snapFrom = (doc: any) => new DocumentSnapshot(new DocRef(pathOf(doc.name)), doc.fields ?? {});

const OPS: Record<string, string> = {
  "==": "EQUAL", "!=": "NOT_EQUAL", "<": "LESS_THAN", "<=": "LESS_THAN_OR_EQUAL", ">": "GREATER_THAN", ">=": "GREATER_THAN_OR_EQUAL",
  "array-contains": "ARRAY_CONTAINS", in: "IN", "not-in": "NOT_IN", "array-contains-any": "ARRAY_CONTAINS_ANY",
};

type TxLike = { id(): Promise<string | undefined> } | undefined;

export class Query {
  constructor(
    protected readonly parentPath: string,
    readonly collectionId: string,
    protected readonly filters: any[] = [],
    protected readonly orders: any[] = [],
    protected readonly max?: number,
  ) {}
  protected next(over: Partial<{ filters: any[]; orders: any[]; max: number }>): Query {
    return new Query(this.parentPath, this.collectionId, over.filters ?? this.filters, over.orders ?? this.orders, over.max ?? this.max);
  }
  where(field: string, op: string, value: unknown) {
    const f = { fieldPath: fp(field.split(".")) };
    const filter = value === null && (op === "==" || op === "!=")
      ? { unaryFilter: { field: f, op: op === "==" ? "IS_NULL" : "IS_NOT_NULL" } }
      : { fieldFilter: { field: f, op: OPS[op], value: encode(value, [], []) } };
    return this.next({ filters: [...this.filters, filter] });
  }
  orderBy(field: string, direction: "asc" | "desc" = "asc") {
    return this.next({ orders: [...this.orders, { field: { fieldPath: fp(field.split(".")) }, direction: direction === "desc" ? "DESCENDING" : "ASCENDING" }] });
  }
  limit(n: number) { return this.next({ max: n }); }

  /** @internal */
  structured() {
    const q: any = { from: [{ collectionId: this.collectionId }] };
    if (this.filters.length === 1) q.where = this.filters[0];
    else if (this.filters.length > 1) q.where = { compositeFilter: { op: "AND", filters: this.filters } };
    if (this.orders.length) q.orderBy = this.orders;
    if (this.max !== undefined) q.limit = this.max;
    return q;
  }
  private url(suffix: string) { return `${firestoreBase()}${this.parentPath ? `/${this.parentPath}` : ""}:${suffix}`; }

  async get(tx?: TxLike): Promise<QuerySnapshot> {
    const transaction = tx ? await tx.id() : undefined;
    const rows = await gfetch<any[]>(this.url("runQuery"), { body: { structuredQuery: this.structured(), ...(transaction ? { transaction } : {}) } });
    return new QuerySnapshot(rows.filter((r) => r.document).map((r) => snapFrom(r.document)));
  }
  count() {
    return {
      get: async () => {
        const rows = await gfetch<any[]>(this.url("runAggregationQuery"), {
          body: { structuredAggregationQuery: { structuredQuery: this.structured(), aggregations: [{ alias: "c", count: {} }] } },
        });
        const n = Number(rows[0]?.result?.aggregateFields?.c?.integerValue ?? 0);
        return { data: () => ({ count: n }) };
      },
    };
  }
}

export class CollectionRef extends Query {
  constructor(readonly path: string) {
    const i = path.lastIndexOf("/");
    super(i === -1 ? "" : path.slice(0, i), path.slice(i + 1));
  }
  get id() { return this.collectionId; }
  get parent(): DocRef | null { return this.parentPath ? new DocRef(this.parentPath) : null; }
  doc(id: string = autoId()) { return new DocRef(`${this.path}/${id}`); }
  async add(data: Record<string, unknown>) {
    const ref = this.doc();
    await commit([buildWrite(ref, "create", data)]);
    return ref;
  }
}

export class DocRef {
  constructor(readonly path: string) {}
  get id() { return this.path.slice(this.path.lastIndexOf("/") + 1); }
  get parent() { return new CollectionRef(this.path.slice(0, this.path.lastIndexOf("/"))); }
  collection(name: string) { return new CollectionRef(`${this.path}/${name}`); }
  async get(tx?: TxLike): Promise<DocumentSnapshot> {
    if (tx) return (await batchGet([this], await tx.id()))[0]!;
    try {
      const doc = await gfetch<any>(`${firestoreBase()}/${this.path}`);
      return new DocumentSnapshot(this, doc.fields ?? {});
    } catch (e) {
      if (e instanceof GoogleError && e.status === 404) return new DocumentSnapshot(this, null);
      throw e;
    }
  }
  async set(data: Record<string, unknown>, opts?: SetOptions) { await commit([buildWrite(this, "set", data, opts)]); }
  async update(data: Record<string, unknown>) { await commit([buildWrite(this, "update", data)]); }
  async delete() { await commit([{ delete: `${firestoreRoot()}/${this.path}` }]); }
}

async function commit(writes: any[], transaction?: string) {
  if (!writes.length && !transaction) return;
  await gfetch(`${firestoreBase()}:commit`, { body: { writes, ...(transaction ? { transaction } : {}) } });
}

async function batchGet(refs: DocRef[], transaction?: string): Promise<DocumentSnapshot[]> {
  if (!refs.length) return [];
  const names = refs.map((r) => `${firestoreRoot()}/${r.path}`);
  const rows = await gfetch<any[]>(`${firestoreBase()}:batchGet`, { body: { documents: names, ...(transaction ? { transaction } : {}) } });
  const byName = new Map<string, any>();
  for (const r of rows) if (r.found) byName.set(r.found.name, r.found.fields ?? {});
  return refs.map((ref, i) => new DocumentSnapshot(ref, byName.get(names[i]!) ?? null));
}

// ── transactions and batches ─────────────────────────────────────────────────
class Transaction {
  private txId: Promise<string> | undefined;
  private writes: any[] = [];
  /** @internal Begins lazily on the first read. */
  id = () => (this.txId ??= gfetch<{ transaction: string }>(`${firestoreBase()}:beginTransaction`, { body: { options: { readWrite: {} } } }).then((r) => r.transaction));
  get started() { return this.txId !== undefined; }
  get(target: DocRef | Query) { return target.get(this); }
  async getAll(...refs: DocRef[]) { return batchGet(refs, await this.id()); }
  set(ref: DocRef, data: Record<string, unknown>, opts?: SetOptions) { this.writes.push(buildWrite(ref, "set", data, opts)); return this; }
  update(ref: DocRef, data: Record<string, unknown>) { this.writes.push(buildWrite(ref, "update", data)); return this; }
  create(ref: DocRef, data: Record<string, unknown>) { this.writes.push(buildWrite(ref, "create", data)); return this; }
  delete(ref: DocRef) { this.writes.push({ delete: `${firestoreRoot()}/${ref.path}` }); return this; }
  async commit() { await commit(this.writes, this.txId ? await this.txId : undefined); }
  async rollback() {
    if (!this.txId) return;
    await gfetch(`${firestoreBase()}:rollback`, { body: { transaction: await this.txId } }).catch(() => undefined);
  }
}

class WriteBatch {
  private writes: any[] = [];
  set(ref: DocRef, data: Record<string, unknown>, opts?: SetOptions) { this.writes.push(buildWrite(ref, "set", data, opts)); return this; }
  update(ref: DocRef, data: Record<string, unknown>) { this.writes.push(buildWrite(ref, "update", data)); return this; }
  create(ref: DocRef, data: Record<string, unknown>) { this.writes.push(buildWrite(ref, "create", data)); return this; }
  delete(ref: DocRef) { this.writes.push({ delete: `${firestoreRoot()}/${ref.path}` }); return this; }
  async commit() { await commit(this.writes); }
}

const db = {
  settings() {},
  collection: (path: string) => new CollectionRef(path),
  doc: (path: string) => new DocRef(path),
  batch: () => new WriteBatch(),
  getAll: (...refs: DocRef[]) => batchGet(refs),
  async runTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const tx = new Transaction();
      try {
        const out = await fn(tx);
        await tx.commit();
        return out;
      } catch (e) {
        await tx.rollback();
        if (e instanceof GoogleError && e.aborted && attempt < 4) continue;
        throw e;
      }
    }
  },
};

export const getFirestore = () => db;
export type { Transaction };
