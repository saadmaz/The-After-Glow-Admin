import { useRef, useState } from "react";
import { collection, orderBy, query, where, limit } from "firebase/firestore";
import { ArrowDown, ArrowUp, ImagePlus, Library, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import type { ImageRef, MediaFolder } from "@shared/schemas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { db } from "@/lib/firebase";
import { useList } from "@/lib/data";
import { uploadAsset, UploadError } from "@/lib/upload";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Spinner, EmptyState } from "./page";
import { cn } from "@/lib/utils";

type MediaDoc = { path: string; url: string; label: string; alt: string; folder: MediaFolder; contentType: string };

function useUploader(folder: MediaFolder, entityId?: string) {
  const [progress, setProgress] = useState<number | null>(null);
  const upload = async (files: File[]): Promise<ImageRef[]> => {
    const out: ImageRef[] = [];
    try {
      for (const file of files) {
        setProgress(0);
        const r = await uploadAsset({ file, folder, entityId, onProgress: setProgress });
        out.push({ path: r.path, url: r.url, alt: r.alt });
      }
    } catch (e) {
      toast.error(e instanceof UploadError ? e.message : errorMessage(e));
    } finally {
      setProgress(null);
    }
    return out;
  };
  return { upload, progress };
}

/** Pick existing images from the media library. */
export function MediaLibraryDialog({ open, onOpenChange, folder, onSelect, multiple }: { open: boolean; onOpenChange: (o: boolean) => void; folder?: MediaFolder; onSelect: (refs: ImageRef[]) => void; multiple?: boolean }) {
  const [filter, setFilter] = useState<MediaFolder | "all">(folder ?? "all");
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const q = filter === "all" ? query(collection(db, "media"), orderBy("createdAt", "desc"), limit(120)) : query(collection(db, "media"), where("folder", "==", filter), orderBy("createdAt", "desc"), limit(120));
  const list = useList<MediaDoc>(["media", "picker", filter], open ? q : null);
  const items = (list.data ?? []).filter((m) => m.contentType.startsWith("image/") && (!search || m.label.toLowerCase().includes(search.toLowerCase())));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Media library</DialogTitle>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          <Input placeholder="Search by name…" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" />
          <select value={filter} onChange={(e) => setFilter(e.target.value as MediaFolder | "all")} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
            <option value="all">All folders</option>
            {["products", "categories", "collections", "homepage", "campaigns", "journal", "brand", "gift-boxes", "reviews"].map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </div>
        <div className="max-h-[55vh] overflow-y-auto">
          {list.isLoading ? (
            <div className="grid place-items-center py-12"><Spinner /></div>
          ) : items.length === 0 ? (
            <EmptyState title="No images here yet" description="Upload images from the Media Library or directly from a form." />
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {items.map((m) => {
                const on = selected.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelected((s) => (on ? s.filter((x) => x !== m.id) : multiple ? [...s, m.id] : [m.id]))}
                    className={cn("group relative overflow-hidden rounded-md border-2 text-left", on ? "border-primary" : "border-transparent")}
                  >
                    <img src={m.url} alt={m.alt} loading="lazy" className="aspect-square w-full bg-muted object-cover" />
                    <span className="block truncate px-1 py-0.5 text-[11px] text-muted-foreground">{m.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            disabled={!selected.length}
            onClick={() => {
              const chosen = (list.data ?? []).filter((m) => selected.includes(m.id)).map((m) => ({ path: m.path, url: m.url, alt: m.alt }));
              onSelect(chosen);
              setSelected([]);
              onOpenChange(false);
            }}
          >
            Use {selected.length > 1 ? `${selected.length} images` : "image"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Single image with upload / choose-from-library / alt text. */
export function ImageField({ label, value, onChange, folder, entityId, hint, aspect = "aspect-video" }: { label: string; value: ImageRef | null; onChange: (v: ImageRef | null) => void; folder: MediaFolder; entityId?: string; hint?: string; aspect?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [lib, setLib] = useState(false);
  const { upload, progress } = useUploader(folder, entityId);
  const canUpload = useAuth().can("media.write");
  return (
    <div className="space-y-1.5">
      <p className="text-[13px] font-medium">{label}</p>
      {value ? (
        <div className="overflow-hidden rounded-md border bg-card">
          <img src={value.url} alt={value.alt} className={cn("w-full bg-muted object-cover", aspect)} />
          <div className="flex items-center gap-2 p-2">
            <Input value={value.alt} placeholder="Alt text (describe the image)" maxLength={300} onChange={(e) => onChange({ ...value, alt: e.target.value })} className="h-8 text-xs" aria-label="Alt text" />
            <Button type="button" variant="ghost" size="icon" aria-label="Remove image" onClick={() => onChange(null)}>
              <Trash2 />
            </Button>
          </div>
        </div>
      ) : (
        <div className={cn("grid place-items-center rounded-md border border-dashed bg-alice/50 p-4 text-center", aspect)}>
          {progress != null ? (
            <div className="text-sm text-muted-foreground"><Spinner className="mx-auto mb-1" />Uploading {progress}%</div>
          ) : (
            <div className="flex flex-wrap justify-center gap-2">
              {canUpload && (
                <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
                  <Upload /> Upload
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" onClick={() => setLib(true)}>
                <Library /> Library
              </Button>
            </div>
          )}
        </div>
      )}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) {
            const [r] = await upload([f]);
            if (r) onChange(r);
          }
        }}
      />
      <MediaLibraryDialog open={lib} onOpenChange={setLib} folder={folder} onSelect={(r) => r[0] && onChange(r[0])} />
    </div>
  );
}

/** Ordered image gallery (index 0 = main image) with alt text per image. */
export function ImageListField({ label, value, onChange, folder, entityId, hint, max = 12 }: { label: string; value: ImageRef[]; onChange: (v: ImageRef[]) => void; folder: MediaFolder; entityId?: string; hint?: string; max?: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [lib, setLib] = useState(false);
  const { upload, progress } = useUploader(folder, entityId);
  const canUpload = useAuth().can("media.write");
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
        <span className="text-xs text-muted-foreground">{value.length}/{max} · first image is the main image</span>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {value.map((img, i) => (
          <div key={img.path} className="overflow-hidden rounded-md border bg-card">
            <div className="relative">
              <img src={img.url} alt={img.alt} className="aspect-square w-full bg-muted object-cover" />
              {i === 0 && <span className="absolute left-1.5 top-1.5 rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground">MAIN</span>}
            </div>
            <div className="space-y-1 p-1.5">
              <Input value={img.alt} placeholder="Alt text" maxLength={300} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, alt: e.target.value } : x)))} className="h-7 text-xs" aria-label={`Alt text for image ${i + 1}`} />
              <div className="flex justify-between">
                <div className="flex">
                  <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Move earlier" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                  <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Move later" disabled={i === value.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                </div>
                <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Remove" onClick={() => onChange(value.filter((_, j) => j !== i))}><Trash2 /></Button>
              </div>
            </div>
          </div>
        ))}
        {value.length < max && (
          <div className="grid aspect-square place-items-center rounded-md border border-dashed bg-alice/50 p-2 text-center">
            {progress != null ? (
              <div className="text-xs text-muted-foreground"><Spinner className="mx-auto mb-1" />{progress}%</div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {canUpload && <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}><ImagePlus /> Upload</Button>}
                <Button type="button" variant="ghost" size="sm" onClick={() => setLib(true)}><Library /> Library</Button>
              </div>
            )}
          </div>
        )}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <input
        ref={input}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
        hidden
        onChange={async (e) => {
          const files = [...(e.target.files ?? [])].slice(0, max - value.length);
          e.target.value = "";
          if (files.length) {
            const added = await upload(files);
            onChange([...value, ...added].slice(0, max));
          }
        }}
      />
      <MediaLibraryDialog open={lib} onOpenChange={setLib} folder={folder} multiple onSelect={(r) => onChange([...value, ...r.filter((x) => !value.some((v) => v.path === x.path))].slice(0, max))} />
    </div>
  );
}
