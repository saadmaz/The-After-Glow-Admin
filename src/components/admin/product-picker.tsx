import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAllProducts } from "@/lib/catalog";
import { StatusBadge } from "./status-badge";

/** Catalogue snapshot for pickers, sorted by name (shares the cached `useAllProducts` query). */
export function useProductOptions(enabled = true) {
  const q = useAllProducts(enabled);
  const data = useMemo(() => (q.data ? [...q.data].sort((a, b) => a.name.localeCompare(b.name)) : undefined), [q.data]);
  return { ...q, data };
}

/** Ordered multi-select of products (homepage sections, collections, related products, discounts). */
export function ProductPicker({ label, value, onChange, max = 50, hint }: { label: string; value: string[]; onChange: (ids: string[]) => void; max?: number; hint?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const products = useProductOptions();
  const byId = useMemo(() => new Map((products.data ?? []).map((p) => [p.id, p])), [products.data]);
  const results = (products.data ?? []).filter((p) => !value.includes(p.id) && (!q || p.name.toLowerCase().includes(q.toLowerCase()))).slice(0, 30);
  const move = (i: number, d: -1 | 1) => {
    const next = [...value];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j]!, next[i]!];
    onChange(next);
  };
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-[13px] font-medium">{label}</p>
        <span className="text-xs text-muted-foreground">{value.length}/{max}</span>
      </div>
      {value.length > 0 && (
        <ul className="divide-y rounded-md border bg-card">
          {value.map((id, i) => {
            const p = byId.get(id);
            return (
              <li key={id} className="flex items-center gap-2 px-2 py-1.5 text-sm">
                {p?.images?.[0] ? <img src={p.images[0].url} alt="" className="size-8 rounded object-cover" /> : <div className="size-8 rounded bg-muted" />}
                <span className="min-w-0 flex-1 truncate">{p?.name ?? <span className="text-muted-foreground">{id} (not found)</span>}</span>
                {p && p.status !== "published" && <StatusBadge status={p.status} />}
                <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Move down" disabled={i === value.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                <Button type="button" variant="ghost" size="icon" className="size-7" aria-label={`Remove ${p?.name ?? id}`} onClick={() => onChange(value.filter((x) => x !== id))}><X /></Button>
              </li>
            );
          })}
        </ul>
      )}
      {value.length < max && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" size="sm"><Plus /> Add product</Button>
          </PopoverTrigger>
          <PopoverContent className="w-80 p-2" align="start">
            <Input autoFocus placeholder="Search products…" value={q} onChange={(e) => setQ(e.target.value)} className="mb-2 h-8" />
            <ul className="max-h-64 overflow-y-auto">
              {results.length === 0 && <li className="px-2 py-3 text-center text-xs text-muted-foreground">{products.isLoading ? "Loading…" : "No matching products"}</li>}
              {results.map((p) => (
                <li key={p.id}>
                  <button type="button" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent" onClick={() => { onChange([...value, p.id]); setQ(""); }}>
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    {p.status !== "published" && <StatusBadge status={p.status} />}
                  </button>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      )}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
