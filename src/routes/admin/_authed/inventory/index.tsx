import { useMemo, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { collection, orderBy, query, where } from "firebase/firestore";
import { History, SlidersHorizontal, X } from "lucide-react";
import { INVENTORY_REASONS } from "@shared/schemas";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader, EmptyState, ErrorState, LoadingRows, Spinner, StatCard } from "@/components/admin/page";
import { RequirePerm, Can } from "@/components/admin/gate";
import { FilterSelect, Pager, SearchInput, TableCard } from "@/components/admin/table";
import { StatusBadge } from "@/components/admin/status-badge";
import { NumberField, SelectField, TextField } from "@/components/admin/fields";
import { useAdminAction } from "@/lib/api";
import { useAllProducts, PRODUCT_CAP } from "@/lib/catalog";
import { db } from "@/lib/firebase";
import { fmtDate, usePaged } from "@/lib/data";
import type { InventoryMovement } from "@/lib/types";

type Search = { filter?: "low" | "out"; product?: string; tab?: "history"; q?: string };

export const Route = createFileRoute("/admin/_authed/inventory/")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    filter: s["filter"] === "low" || s["filter"] === "out" ? s["filter"] : undefined,
    product: typeof s["product"] === "string" && s["product"] ? s["product"] : undefined,
    tab: s["tab"] === "history" ? "history" : undefined,
    q: typeof s["q"] === "string" && s["q"] ? s["q"] : undefined,
  }),
  component: () => (
    <RequirePerm perm="inventory.read">
      <InventoryPage />
    </RequirePerm>
  ),
});

export const REASON_LABELS: Record<InventoryMovement["reason"], string> = {
  received: "New stock received",
  damaged: "Damaged stock",
  correction: "Manual correction",
  return: "Customer return",
  order: "Order fulfilment",
  order_cancelled: "Order cancelled (restock)",
};

type StockRow = {
  key: string;
  productId: string;
  productName: string;
  image: string | null;
  variantId: string | null;
  variantLabel: string | null;
  sku: string;
  tracked: boolean;
  stock: number;
  threshold: number;
  state: "out" | "low" | "ok" | "untracked";
  status: string;
};

function rowState(tracked: boolean, stock: number, threshold: number, unavailable: boolean): StockRow["state"] {
  if (unavailable) return "out";
  if (!tracked) return "untracked";
  if (stock <= 0) return "out";
  if (stock <= threshold) return "low";
  return "ok";
}

const STATE_BADGE: Record<StockRow["state"], { status: string; label: string }> = {
  out: { status: "out_of_stock", label: "Out of stock" },
  low: { status: "low_stock", label: "Low stock" },
  ok: { status: "in_stock", label: "In stock" },
  untracked: { status: "discontinued", label: "Not tracked" },
};

const PAGE = 30;

function InventoryPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const setSearch = (patch: Partial<Search>) => void navigate({ search: (s: Search) => ({ ...s, ...patch }), replace: true });
  const products = useAllProducts();
  const [page, setPage] = useState(0);
  const [adjusting, setAdjusting] = useState<StockRow | null>(null);

  const allRows = useMemo<StockRow[]>(() => {
    const out: StockRow[] = [];
    for (const p of products.data ?? []) {
      if (p.status === "archived") continue;
      const tracked = !!p.inventory?.track;
      const threshold = p.inventory?.lowStockThreshold ?? 0;
      const unavailable = p.availability === "out_of_stock" || p.availability === "discontinued";
      const base = { productId: p.id, productName: p.name, image: p.images?.[0]?.url ?? null, tracked, threshold, status: p.status };
      if (p.hasVariants && p.variants?.length) {
        for (const v of p.variants)
          out.push({ ...base, key: `${p.id}:${v.id}`, variantId: v.id, variantLabel: v.label, sku: v.sku || p.sku, stock: v.stock ?? 0, state: rowState(tracked, v.stock ?? 0, threshold, unavailable || !v.available) });
      } else {
        out.push({ ...base, key: p.id, variantId: null, variantLabel: null, sku: p.sku, stock: p.inventory?.stock ?? 0, state: rowState(tracked, p.inventory?.stock ?? 0, threshold, unavailable) });
      }
    }
    return out;
  }, [products.data]);

  const rows = useMemo(() => {
    const q = (search.q ?? "").trim().toLowerCase();
    return allRows
      .filter((r) => (!search.filter || r.state === search.filter) && (!search.product || r.productId === search.product) && (!q || `${r.productName} ${r.variantLabel ?? ""} ${r.sku}`.toLowerCase().includes(q)))
      .sort((a, b) => ({ out: 0, low: 1, ok: 2, untracked: 3 })[a.state] - ({ out: 0, low: 1, ok: 2, untracked: 3 })[b.state] || a.stock - b.stock);
  }, [allRows, search]);

  const counts = useMemo(() => ({ out: allRows.filter((r) => r.state === "out").length, low: allRows.filter((r) => r.state === "low").length, units: allRows.filter((r) => r.tracked).reduce((n, r) => n + Math.max(0, r.stock), 0) }), [allRows]);
  const pageRows = rows.slice(page * PAGE, page * PAGE + PAGE);
  const productName = search.product ? (products.data ?? []).find((p) => p.id === search.product)?.name : null;

  return (
    <div>
      <PageHeader title="Inventory" description="Stock levels for every product and variant. Every change is recorded in the history." />
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <StatCard label="Out of stock" value={counts.out} tone={counts.out ? "warning" : "default"} />
        <StatCard label="Low stock" value={counts.low} tone={counts.low ? "warning" : "default"} />
        <StatCard label="Units on hand (tracked)" value={counts.units.toLocaleString("en-US")} />
      </div>
      <Tabs value={search.tab ?? "stock"} onValueChange={(v) => setSearch({ tab: v === "history" ? "history" : undefined })} className="mb-4">
        <TabsList>
          <TabsTrigger value="stock">Stock levels</TabsTrigger>
          <TabsTrigger value="history"><History className="size-3.5" /> History</TabsTrigger>
        </TabsList>
      </Tabs>
      {search.product && (
        <div className="mb-3 inline-flex items-center gap-2 rounded-md bg-alice px-3 py-1.5 text-sm">
          Showing <strong>{productName ?? search.product}</strong>
          <button aria-label="Show all products" onClick={() => setSearch({ product: undefined })} className="text-muted-foreground hover:text-foreground"><X className="size-4" /></button>
        </div>
      )}
      {search.tab === "history" ? (
        <MovementHistory productId={search.product ?? null} />
      ) : (
        <TableCard
          toolbar={
            <>
              <SearchInput value={search.q ?? ""} onChange={(v) => { setPage(0); setSearch({ q: v || undefined }); }} placeholder="Product, variant or SKU…" />
              <FilterSelect label="Stock filter" value={search.filter ?? ""} onChange={(v) => { setPage(0); setSearch({ filter: (v || undefined) as Search["filter"] }); }} options={[{ value: "", label: "All stock levels" }, { value: "low", label: "Low stock" }, { value: "out", label: "Out of stock" }]} />
            </>
          }
          footer={rows.length > 0 && <Pager page={page} hasMore={(page + 1) * PAGE < rows.length} onPrev={() => setPage((p) => p - 1)} onNext={() => setPage((p) => p + 1)} count={pageRows.length} />}
        >
          {products.isLoading ? (
            <LoadingRows />
          ) : products.isError ? (
            <ErrorState error={products.error} onRetry={() => products.refetch()} />
          ) : rows.length === 0 ? (
            <EmptyState title={allRows.length ? "Nothing matches" : "No products yet"} description={allRows.length ? "Try a different filter." : "Add products to start tracking stock."} />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead>Variant</TableHead>
                  <TableHead>SKU</TableHead>
                  <TableHead className="text-right">Available</TableHead>
                  <TableHead className="text-right">Alert at</TableHead>
                  <TableHead>State</TableHead>
                  <TableHead className="w-40" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.map((r) => (
                  <TableRow key={r.key}>
                    <TableCell>
                      <Link to="/admin/products/$id/edit" params={{ id: r.productId }} className="flex items-center gap-3 hover:text-primary">
                        {r.image ? <img src={r.image} alt="" className="size-9 rounded object-cover" /> : <div className="size-9 rounded bg-muted" />}
                        <span className="max-w-56 truncate font-medium">{r.productName}</span>
                      </Link>
                    </TableCell>
                    <TableCell className="text-sm">{r.variantLabel ?? "—"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{r.sku || "—"}</TableCell>
                    <TableCell className="text-right font-medium tabular">{r.stock}</TableCell>
                    <TableCell className="text-right text-muted-foreground tabular">{r.tracked ? r.threshold : "—"}</TableCell>
                    <TableCell><StatusBadge {...STATE_BADGE[r.state]} /></TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Can perm="inventory.adjust">
                          <Button size="sm" variant="outline" onClick={() => setAdjusting(r)}><SlidersHorizontal /> Adjust</Button>
                        </Can>
                        <Button size="sm" variant="ghost" aria-label={`History for ${r.productName}`} onClick={() => setSearch({ product: r.productId, tab: "history" })}><History /></Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </TableCard>
      )}
      {(products.data?.length ?? 0) >= PRODUCT_CAP && <p className="mt-2 text-xs text-warning">Showing the {PRODUCT_CAP} most recently updated products.</p>}
      <AdjustDialog row={adjusting} onClose={() => setAdjusting(null)} />
    </div>
  );
}

const MANUAL_REASONS = INVENTORY_REASONS.map((r) => ({ value: r, label: REASON_LABELS[r] }));

function AdjustDialog({ row, onClose }: { row: StockRow | null; onClose: () => void }) {
  const [mode, setMode] = useState<"add" | "remove" | "set">("add");
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState<(typeof INVENTORY_REASONS)[number]>("received");
  const [note, setNote] = useState("");
  const m = useAdminAction<{ productId: string; variantId: string | null; mode: "delta" | "set"; amount: number; reason: string; note: string | null }, { previous: number; next: number }>("inventory.adjust", {
    success: (r) => `Stock updated: ${r.previous} → ${r.next}`,
    invalidate: [["products"], ["inventoryMovements"]],
  });
  const current = row?.stock ?? 0;
  const n = amount ?? 0;
  const next = mode === "add" ? current + n : mode === "remove" ? current - n : n;
  const error = amount == null || (mode !== "set" && n <= 0) ? "Enter a quantity" : next < 0 ? `Only ${current} in stock — stock can't go below zero.` : next === current ? "That doesn't change the stock level." : null;
  const reset = () => {
    setMode("add");
    setAmount(null);
    setReason("received");
    setNote("");
  };
  return (
    <Dialog open={!!row} onOpenChange={(o) => { if (!o && !m.isPending) { reset(); onClose(); } }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Adjust stock</DialogTitle>
          <DialogDescription>
            {row?.productName}{row?.variantLabel ? ` — ${row.variantLabel}` : ""}. Currently <strong>{current}</strong> in stock.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-1 rounded-md bg-muted p-1" role="radiogroup" aria-label="Adjustment type">
            {(["add", "remove", "set"] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={mode === k}
                onClick={() => {
                  setMode(k);
                  if (k === "remove" && reason === "received") setReason("damaged");
                  if (k === "add" && reason === "damaged") setReason("received");
                  if (k === "set") setReason("correction");
                }}
                className={`rounded px-2 py-1.5 text-sm ${mode === k ? "bg-card font-medium shadow-xs" : "text-muted-foreground"}`}
              >
                {k === "add" ? "Add stock" : k === "remove" ? "Remove stock" : "Set exact count"}
              </button>
            ))}
          </div>
          <NumberField label={mode === "set" ? "New stock level" : "Quantity"} value={amount} min={0} max={1_000_000} nullable onChange={setAmount} hint={amount != null && next >= 0 ? `New stock level will be ${next}` : undefined} error={amount != null ? error : null} />
          <SelectField label="Reason" value={reason} onChange={setReason} options={MANUAL_REASONS} hint="Sales and cancellations adjust stock automatically." />
          <TextField label="Note" value={note} onChange={setNote} maxLength={300} placeholder="Optional — e.g. supplier invoice number" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => { reset(); onClose(); }} disabled={m.isPending}>Cancel</Button>
          <Button
            disabled={!!error || m.isPending || !row}
            onClick={async () => {
              if (!row) return;
              await m.mutateAsync({
                productId: row.productId,
                variantId: row.variantId,
                mode: mode === "set" ? "set" : "delta",
                amount: mode === "set" ? n : mode === "add" ? n : -n,
                reason,
                note: note.trim() || null,
              });
              reset();
              onClose();
            }}
          >
            {m.isPending && <Spinner />} Save adjustment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MovementHistory({ productId }: { productId: string | null }) {
  const q = useMemo(
    () =>
      productId
        ? query(collection(db, "inventoryMovements"), where("productId", "==", productId), orderBy("createdAt", "desc"))
        : query(collection(db, "inventoryMovements"), orderBy("createdAt", "desc")),
    [productId],
  );
  const paged = usePaged<InventoryMovement>(["inventoryMovements", productId ?? "all"], q, 30);
  return (
    <TableCard footer={paged.rows.length > 0 && <Pager page={paged.page} hasMore={paged.hasMore} onPrev={paged.prev} onNext={paged.next} count={paged.rows.length} loading={paged.isFetching} />}>
      {paged.isLoading ? (
        <LoadingRows />
      ) : paged.isError ? (
        <ErrorState error={paged.error} onRetry={() => paged.refetch()} />
      ) : paged.rows.length === 0 ? (
        <EmptyState title="No stock movements yet" description="Adjustments, orders, cancellations and returns are recorded here." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Product</TableHead>
              <TableHead>Variant</TableHead>
              <TableHead className="text-right">Before</TableHead>
              <TableHead className="text-right">Change</TableHead>
              <TableHead className="text-right">After</TableHead>
              <TableHead>Reason</TableHead>
              <TableHead>By</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paged.rows.map((m) => (
              <TableRow key={m.id}>
                <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{fmtDate(m.createdAt, true)}</TableCell>
                <TableCell className="max-w-48 truncate text-sm">{m.productName}</TableCell>
                <TableCell className="text-sm">{m.variantLabel ?? "—"}</TableCell>
                <TableCell className="text-right tabular">{m.previous}</TableCell>
                <TableCell className={`text-right font-medium tabular ${m.delta < 0 ? "text-destructive" : "text-success"}`}>{m.delta > 0 ? `+${m.delta}` : m.delta}</TableCell>
                <TableCell className="text-right tabular">{m.next}</TableCell>
                <TableCell className="text-sm">
                  {REASON_LABELS[m.reason] ?? m.reason}
                  {m.orderId && <Link to="/admin/orders/$id" params={{ id: m.orderId }} className="ml-1 text-xs text-primary hover:underline">view order</Link>}
                  {m.note && <span className="block text-xs text-muted-foreground">{m.note}</span>}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">{m.actorRole === "storefront" ? "Storefront" : m.actorRole.replace(/_/g, " ")}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </TableCard>
  );
}
