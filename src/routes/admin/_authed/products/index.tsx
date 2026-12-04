import { useMemo, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Archive, Plus, Rocket, Undo2 } from "lucide-react";
import { effectivePrice } from "@shared/pricing";
import { formatLKR } from "@shared/text";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader, EmptyState, ErrorState, LoadingRows } from "@/components/admin/page";
import { RequirePerm, Can } from "@/components/admin/gate";
import { FilterSelect, Pager, SearchInput, TableCard } from "@/components/admin/table";
import { StatusBadge } from "@/components/admin/status-badge";
import { ConfirmAction } from "@/components/admin/confirm";
import { useAdminAction } from "@/lib/api";
import { useAllProducts, useCategories, PRODUCT_CAP } from "@/lib/catalog";
import { fmtDate, toMillis, type WithId } from "@/lib/data";
import type { ProductDoc } from "@/lib/types";

type Search = { q?: string; status?: string; category?: string; stock?: string; sort?: string };

export const Route = createFileRoute("/admin/_authed/products/")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    q: typeof s["q"] === "string" ? s["q"] : undefined,
    status: typeof s["status"] === "string" ? s["status"] : undefined,
    category: typeof s["category"] === "string" ? s["category"] : undefined,
    stock: typeof s["stock"] === "string" ? s["stock"] : undefined,
    sort: typeof s["sort"] === "string" ? s["sort"] : undefined,
  }),
  component: () => (
    <RequirePerm perm="catalog.read">
      <ProductsPage />
    </RequirePerm>
  ),
});

const PAGE = 25;

export function stockState(p: ProductDoc): "out" | "low" | "ok" | "untracked" {
  if (p.availability === "out_of_stock") return "out";
  if (!p.inventory?.track) return "untracked";
  if ((p.inventory.stock ?? 0) <= 0) return "out";
  if ((p.inventory.stock ?? 0) <= (p.inventory.lowStockThreshold ?? 0)) return "low";
  return "ok";
}

function ProductsPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const setSearch = (patch: Partial<Search>) => void navigate({ search: (s: Search) => ({ ...s, ...patch }), replace: true });
  const products = useAllProducts();
  const cats = useCategories();
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const status = search.status ?? "active";
  const sort = search.sort ?? "updated";

  const setStatus = useAdminAction<{ ids: string[]; status: string }, { changed: number; errors: string[] }>("products.setStatus", {
    success: (r) => (r.errors.length ? `${r.changed} updated. Skipped: ${r.errors.join("; ")}` : `${r.changed} product(s) updated`),
    invalidate: [["products"]],
  });

  const rows = useMemo(() => {
    const q = (search.q ?? "").trim().toLowerCase();
    let list = (products.data ?? []).filter((p) => {
      if (status === "active" ? p.status === "archived" : status !== "all" && p.status !== status) return false;
      if (search.category && p.categoryId !== search.category) return false;
      if (search.stock && search.stock !== stockState(p)) return false;
      if (q && !`${p.name} ${p.sku} ${p.id} ${(p.variants ?? []).map((v) => v.sku).join(" ")} ${(p.tags ?? []).join(" ")}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const by: Record<string, (a: WithId<ProductDoc>, b: WithId<ProductDoc>) => number> = {
      updated: (a, b) => (toMillis(b.updatedAt) ?? 0) - (toMillis(a.updatedAt) ?? 0),
      name: (a, b) => a.name.localeCompare(b.name),
      "price-asc": (a, b) => effectivePrice(a.price, a.salePrice) - effectivePrice(b.price, b.salePrice),
      "price-desc": (a, b) => effectivePrice(b.price, b.salePrice) - effectivePrice(a.price, a.salePrice),
      stock: (a, b) => (a.inventory?.stock ?? 0) - (b.inventory?.stock ?? 0),
    };
    list = [...list].sort(by[sort] ?? by["updated"]);
    return list;
  }, [products.data, search, status, sort]);

  const pageRows = rows.slice(page * PAGE, page * PAGE + PAGE);
  const allOnPage = pageRows.length > 0 && pageRows.every((r) => selected.includes(r.id));
  const bulk = async (s: string) => {
    await setStatus.mutateAsync({ ids: selected, status: s });
    setSelected([]);
  };

  return (
    <div>
      <PageHeader
        title="Products"
        description="Everything in the catalogue. Only published products appear on the storefront."
        actions={
          <Can perm="catalog.write">
            <Button asChild>
              <Link to="/admin/products/new"><Plus /> Add product</Link>
            </Button>
          </Can>
        }
      />
      <TableCard
        toolbar={
          <>
            <SearchInput value={search.q ?? ""} onChange={(q) => { setPage(0); setSearch({ q: q || undefined }); }} placeholder="Search name, SKU, tag…" />
            <FilterSelect label="Status" value={status} onChange={(v) => { setPage(0); setSearch({ status: v }); }} options={[
              { value: "active", label: "All except archived" }, { value: "all", label: "All statuses" }, { value: "draft", label: "Draft" }, { value: "published", label: "Published" }, { value: "archived", label: "Archived" },
            ]} />
            <FilterSelect label="Category" value={search.category ?? ""} onChange={(v) => { setPage(0); setSearch({ category: v || undefined }); }} options={[{ value: "", label: "All categories" }, ...(cats.data ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
            <FilterSelect label="Stock" value={search.stock ?? ""} onChange={(v) => { setPage(0); setSearch({ stock: v || undefined }); }} options={[
              { value: "", label: "Any stock" }, { value: "ok", label: "In stock" }, { value: "low", label: "Low stock" }, { value: "out", label: "Out of stock" }, { value: "untracked", label: "Not tracked" },
            ]} />
            <FilterSelect label="Sort" value={sort} onChange={(v) => setSearch({ sort: v })} options={[
              { value: "updated", label: "Recently updated" }, { value: "name", label: "Name A–Z" }, { value: "price-asc", label: "Price: low to high" }, { value: "price-desc", label: "Price: high to low" }, { value: "stock", label: "Stock: lowest first" },
            ]} />
            {selected.length > 0 && (
              <div className="ml-auto flex items-center gap-2 rounded-md bg-alice px-2 py-1">
                <span className="text-xs font-medium">{selected.length} selected</span>
                <Can perm="catalog.publish">
                  <Button size="sm" variant="outline" disabled={setStatus.isPending} onClick={() => bulk("published")}><Rocket /> Publish</Button>
                  <Button size="sm" variant="outline" disabled={setStatus.isPending} onClick={() => bulk("draft")}><Undo2 /> Unpublish</Button>
                  <ConfirmAction
                    title={`Archive ${selected.length} product(s)?`}
                    description="Archived products are hidden from the storefront. You can restore them later."
                    confirmLabel="Archive"
                    destructive
                    onConfirm={() => bulk("archived")}
                    trigger={(open) => <Button size="sm" variant="outline" onClick={open}><Archive /> Archive</Button>}
                  />
                </Can>
              </div>
            )}
          </>
        }
        footer={rows.length > 0 && <Pager page={page} hasMore={(page + 1) * PAGE < rows.length} onPrev={() => setPage((p) => p - 1)} onNext={() => setPage((p) => p + 1)} count={pageRows.length} />}
      >
        {products.isLoading ? (
          <LoadingRows />
        ) : products.isError ? (
          <ErrorState error={products.error} onRetry={() => products.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            title={products.data?.length ? "No products match these filters" : "No products yet"}
            description={products.data?.length ? "Try clearing the search or filters." : "Add your first product to start building the catalogue."}
            action={!products.data?.length && <Can perm="catalog.write"><Button asChild><Link to="/admin/products/new"><Plus /> Add product</Link></Button></Can>}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox aria-label="Select all on page" checked={allOnPage} onCheckedChange={(on) => setSelected((s) => (on ? [...new Set([...s, ...pageRows.map((r) => r.id)])] : s.filter((id) => !pageRows.some((r) => r.id === id))))} />
                </TableHead>
                <TableHead>Product</TableHead>
                <TableHead>SKU</TableHead>
                <TableHead>Category</TableHead>
                <TableHead className="text-right">Price</TableHead>
                <TableHead className="text-right">Sale</TableHead>
                <TableHead className="text-right">Stock</TableHead>
                <TableHead>Availability</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.map((p) => {
                const st = stockState(p);
                return (
                  <TableRow key={p.id} data-state={selected.includes(p.id) ? "selected" : undefined}>
                    <TableCell>
                      <Checkbox aria-label={`Select ${p.name}`} checked={selected.includes(p.id)} onCheckedChange={(on) => setSelected((s) => (on ? [...s, p.id] : s.filter((x) => x !== p.id)))} />
                    </TableCell>
                    <TableCell>
                      <Link to="/admin/products/$id/edit" params={{ id: p.id }} className="flex items-center gap-3 hover:text-primary">
                        {p.images?.[0] ? <img src={p.images[0].url} alt="" className="size-10 rounded object-cover" /> : <div className="size-10 rounded bg-muted" />}
                        <span className="min-w-0">
                          <span className="block max-w-64 truncate font-medium">{p.name}</span>
                          {p.hasVariants && <span className="text-xs text-muted-foreground">{p.variants.length} variants</span>}
                        </span>
                      </Link>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{p.sku || "-"}</TableCell>
                    <TableCell className="text-sm">{p.categoryName}</TableCell>
                    <TableCell className="text-right tabular">{formatLKR(p.price)}</TableCell>
                    <TableCell className="text-right tabular">{p.salePrice != null ? formatLKR(p.salePrice) : "-"}</TableCell>
                    <TableCell className="text-right tabular">{p.inventory?.track ? p.inventory.stock : <span className="text-xs text-muted-foreground">-</span>}</TableCell>
                    <TableCell>{st === "low" ? <StatusBadge status="low_stock" label="Low stock" /> : <StatusBadge status={p.availability} />}</TableCell>
                    <TableCell><StatusBadge status={p.status} /></TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{fmtDate(p.updatedAt)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </TableCard>
      {(products.data?.length ?? 0) >= PRODUCT_CAP && <p className="mt-2 text-xs text-warning">Showing the {PRODUCT_CAP} most recently updated products.</p>}
    </div>
  );
}
