import { useEffect, useMemo, useState } from "react";
import { useQuery, type QueryKey } from "@tanstack/react-query";
import {
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  query,
  startAfter,
  Timestamp,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "./firebase";

export type WithId<T> = T & { id: string };

export function toDate(v: unknown): Date | null {
  if (v instanceof Timestamp) return v.toDate();
  if (v instanceof Date) return v;
  if (typeof v === "number") return new Date(v);
  return null;
}
export function toMillis(v: unknown): number | null {
  return toDate(v)?.getTime() ?? null;
}

export function fmtDate(v: unknown, withTime = false): string {
  const d = toDate(v);
  if (!d) return "—";
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

export function snapData<T>(s: QueryDocumentSnapshot<DocumentData>): WithId<T> {
  return { id: s.id, ...(s.data() as T) };
}

/** One document, cached by TanStack Query. */
export function useDocument<T>(path: string | null, opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["doc", path],
    enabled: !!path && opts.enabled !== false,
    queryFn: async () => {
      const s = await getDoc(doc(db, path!));
      return s.exists() ? ({ id: s.id, ...(s.data() as T) } as WithId<T>) : null;
    },
  });
}

/** A bounded list query (always pass a limit in `q`). */
export function useList<T>(key: QueryKey, q: Query | null, opts: { enabled?: boolean; refetchInterval?: number } = {}) {
  return useQuery({
    queryKey: key,
    enabled: !!q && opts.enabled !== false,
    refetchInterval: opts.refetchInterval,
    queryFn: async () => (await getDocs(q!)).docs.map((d) => snapData<T>(d)),
  });
}

/** Server-side count aggregation — costs 1 read per 1000 matched docs instead of reading them all. */
export function useCount(key: QueryKey, q: Query | null, opts: { enabled?: boolean; refetchInterval?: number } = {}) {
  return useQuery({
    queryKey: ["count", ...key],
    enabled: !!q && opts.enabled !== false,
    refetchInterval: opts.refetchInterval,
    queryFn: async () => (await getCountFromServer(q!)).data().count,
  });
}

/**
 * Cursor pagination (Next / Previous) over a Firestore query. Reads only one page at a time.
 * `key` must change whenever the filters in `base` change.
 */
export function usePaged<T>(key: QueryKey, base: Query | null, pageSize = 25) {
  const [cursors, setCursors] = useState<QueryDocumentSnapshot[]>([]);
  const keyStr = JSON.stringify(key);
  useEffect(() => setCursors([]), [keyStr]);
  const page = cursors.length;
  const q = useQuery({
    queryKey: [...key, "page", page],
    enabled: !!base,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const cursor = cursors[page - 1];
      const qq = cursor ? query(base!, startAfter(cursor), limit(pageSize + 1)) : query(base!, limit(pageSize + 1));
      const s = await getDocs(qq);
      return { snaps: s.docs.slice(0, pageSize), hasMore: s.docs.length > pageSize };
    },
  });
  const rows = useMemo(() => (q.data?.snaps ?? []).map((d) => snapData<T>(d)), [q.data]);
  return {
    ...q,
    rows,
    page,
    hasMore: q.data?.hasMore ?? false,
    next: () => {
      const last = q.data?.snaps.at(-1);
      if (last) setCursors((c) => [...c, last]);
    },
    prev: () => setCursors((c) => c.slice(0, -1)),
    reset: () => setCursors([]),
  };
}
