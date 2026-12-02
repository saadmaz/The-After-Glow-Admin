import { useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { collection, orderBy, query, where } from "firebase/firestore";
import { Copy, FileVideo, Link2, Save, Search as SearchIcon, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { MEDIA_FOLDERS, type MediaFolder } from "@shared/schemas";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader, EmptyState, ErrorState, LoadingRows, Spinner } from "@/components/admin/page";
import { RequirePerm, Can } from "@/components/admin/gate";
import { FilterSelect, Pager, SearchInput, TableCard } from "@/components/admin/table";
import { TextField } from "@/components/admin/fields";
import { ConfirmAction } from "@/components/admin/confirm";
import { callAdmin, errorMessage, useAdminAction } from "@/lib/api";
import { db } from "@/lib/firebase";
import { fmtDate, usePaged, type WithId } from "@/lib/data";
import { uploadAsset, UploadError } from "@/lib/upload";
import { useAuth } from "@/lib/auth";
import type { MediaDoc } from "@/lib/types";

export const Route = createFileRoute("/admin/_authed/media/")({
  component: () => (
    <RequirePerm perm="media.read">
      <MediaPage />
    </RequirePerm>
  ),
});

const FOLDER_LABELS: Record<MediaFolder, string> = {
  products: "Products", categories: "Categories", collections: "Collections", homepage: "Homepage", campaigns: "Campaigns",
  journal: "Journal", brand: "Brand", "gift-boxes": "Gift Boxes", reviews: "Customer Reviews",
};

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
  } catch {
    toast.error("Couldn't access the clipboard");
  }
}

function MediaPage() {
  const qc = useQueryClient();
  const [folder, setFolder] = useState<MediaFolder | "all">("all");
  const [uploadFolder, setUploadFolder] = useState<MediaFolder>("brand");
  const [q, setQ] = useState("");
  const [uploads, setUploads] = useState<{ name: string; pct: number; error?: string }[]>([]);
  const [open, setOpen] = useState<WithId<MediaDoc> | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const col = collection(db, "media");
  const paged = usePaged<MediaDoc>(["media", "list", folder], folder === "all" ? query(col, orderBy("createdAt", "desc")) : query(col, where("folder", "==", folder), orderBy("createdAt", "desc")), 48);
  const rows = paged.rows.filter((m) => !q || `${m.label} ${m.alt} ${m.path}`.toLowerCase().includes(q.toLowerCase()));

  const uploadFiles = async (files: File[]) => {
    setUploads(files.map((f) => ({ name: f.name, pct: 0 })));
    for (let i = 0; i < files.length; i++) {
      try {
        await uploadAsset({ file: files[i]!, folder: uploadFolder, allowVideo: true, onProgress: (pct) => setUploads((u) => u.map((x, j) => (j === i ? { ...x, pct } : x))) });
        setUploads((u) => u.map((x, j) => (j === i ? { ...x, pct: 100 } : x)));
      } catch (e) {
        const msg = e instanceof UploadError ? e.message : errorMessage(e);
        setUploads((u) => u.map((x, j) => (j === i ? { ...x, error: msg } : x)));
      }
    }
    await qc.invalidateQueries({ queryKey: ["media"] });
    setTimeout(() => setUploads((u) => u.filter((x) => x.error)), 2500);
  };

  return (
    <div>
      <PageHeader
        title="Media Library"
        description="Images and videos stored in Firebase Storage. Images are resized and converted to WebP on upload."
        actions={
          <Can perm="media.write">
            <FilterSelect label="Upload to folder" value={uploadFolder} onChange={setUploadFolder} options={MEDIA_FOLDERS.map((f) => ({ value: f, label: `Upload to: ${FOLDER_LABELS[f]}` }))} />
            <Button onClick={() => input.current?.click()} disabled={uploads.some((u) => u.pct < 100 && !u.error)}>
              <Upload /> Upload files
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              accept="image/jpeg,image/png,image/webp,image/avif,image/gif,video/mp4,video/webm"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])].slice(0, 20);
                e.target.value = "";
                if (files.length) void uploadFiles(files);
              }}
            />
          </Can>
        }
      />
      {uploads.length > 0 && (
        <div className="mb-4 space-y-1.5 rounded-lg border bg-card p-3" aria-live="polite">
          {uploads.map((u, i) => (
            <div key={i} className="text-xs">
              <div className="flex justify-between">
                <span className="truncate">{u.name}</span>
                <span className={u.error ? "text-destructive" : "text-muted-foreground"}>{u.error ?? (u.pct >= 100 ? "Done" : `${u.pct}%`)}</span>
              </div>
              {!u.error && (
                <div className="mt-1 h-1 overflow-hidden rounded bg-muted">
                  <div className="h-full bg-primary transition-all" style={{ width: `${u.pct}%` }} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <TableCard
        toolbar={
          <>
            <SearchInput value={q} onChange={setQ} placeholder="Filter this page by name or alt text…" />
            <FilterSelect label="Folder" value={folder} onChange={setFolder} options={[{ value: "all", label: "All folders" }, ...MEDIA_FOLDERS.map((f) => ({ value: f, label: FOLDER_LABELS[f] }))]} />
          </>
        }
        footer={paged.rows.length > 0 && <Pager page={paged.page} hasMore={paged.hasMore} onPrev={paged.prev} onNext={paged.next} count={paged.rows.length} loading={paged.isFetching} />}
      >
        {paged.isLoading ? (
          <LoadingRows />
        ) : paged.isError ? (
          <ErrorState error={paged.error} onRetry={() => paged.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<SearchIcon className="size-5" />} title={paged.rows.length ? "Nothing matches on this page" : "No media here yet"} description="Upload images here or directly from product, journal and homepage forms." />
        ) : (
          <div className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-4 lg:grid-cols-6">
            {rows.map((m) => (
              <button key={m.id} type="button" onClick={() => setOpen(m)} className="group overflow-hidden rounded-md border bg-card text-left hover:border-primary">
                {m.contentType.startsWith("video/") ? (
                  <div className="grid aspect-square place-items-center bg-muted text-muted-foreground"><FileVideo className="size-8" /></div>
                ) : (
                  <img src={m.url} alt={m.alt} loading="lazy" className="aspect-square w-full bg-muted object-cover" />
                )}
                <span className="block truncate px-2 pt-1.5 text-xs font-medium">{m.label || m.path.split("/").pop()}</span>
                <span className="block px-2 pb-1.5 text-[11px] text-muted-foreground">
                  {FOLDER_LABELS[m.folder as MediaFolder] ?? m.folder} · {formatBytes(m.size)}
                </span>
              </button>
            ))}
          </div>
        )}
      </TableCard>
      {open && <AssetDialog key={open.id} asset={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function AssetDialog({ asset, onClose }: { asset: WithId<MediaDoc>; onClose: () => void }) {
  const [label, setLabel] = useState(asset.label);
  const [alt, setAlt] = useState(asset.alt);
  const [usage, setUsage] = useState<string[] | null>(null);
  const [checking, setChecking] = useState(false);
  const update = useAdminAction<{ id: string; label: string; alt: string }>("media.update", { success: "Asset updated", invalidate: [["media"]] });
  const del = useAdminAction<{ id: string }>("media.delete", { success: "Asset deleted", invalidate: [["media"]] });
  const isVideo = asset.contentType.startsWith("video/");
  const canWrite = useAuth().can("media.write");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="truncate">{asset.label || "Asset"}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-5 md:grid-cols-[1.2fr_1fr]">
          <div className="grid place-items-center rounded-md bg-alice p-2">
            {isVideo ? <video src={asset.url} controls className="max-h-[50vh] w-full" /> : <img src={asset.url} alt={asset.alt} className="max-h-[50vh] object-contain" />}
          </div>
          <div className="space-y-3 text-sm">
            <dl className="grid grid-cols-2 gap-2 text-xs">
              <div><dt className="text-muted-foreground">Type</dt><dd>{asset.contentType}</dd></div>
              <div><dt className="text-muted-foreground">Size</dt><dd>{formatBytes(asset.size)}</dd></div>
              <div><dt className="text-muted-foreground">Dimensions</dt><dd>{asset.width && asset.height ? `${asset.width}×${asset.height}` : "—"}</dd></div>
              <div><dt className="text-muted-foreground">Uploaded</dt><dd>{fmtDate(asset.createdAt, true)}</dd></div>
            </dl>
            <p className="break-all rounded bg-muted px-2 py-1 font-mono text-[11px]">{asset.path}</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => copy(asset.url, "URL")}><Link2 /> Copy URL</Button>
              <Button size="sm" variant="outline" onClick={() => copy(asset.path, "Path")}><Copy /> Copy path</Button>
            </div>
            <fieldset disabled={!canWrite} className="space-y-3">
              <TextField label="Display label" value={label} onChange={setLabel} maxLength={120} />
              <TextField label="Alt text" value={alt} onChange={setAlt} maxLength={300} multiline rows={2} hint="Describe the image for screen readers. Used as the default when the image is picked." />
              <Can perm="media.write">
                <Button size="sm" onClick={() => update.mutate({ id: asset.id, label, alt })} disabled={update.isPending || (label === asset.label && alt === asset.alt)}>
                  {update.isPending ? <Spinner /> : <Save />} Save details
                </Button>
              </Can>
            </fieldset>
            <div className="border-t pt-3">
              <Button
                size="sm"
                variant="ghost"
                disabled={checking}
                onClick={async () => {
                  setChecking(true);
                  try {
                    setUsage((await callAdmin<{ usedBy: string[] }>("media.usage", { id: asset.id })).usedBy);
                  } catch (e) {
                    toast.error(errorMessage(e));
                  } finally {
                    setChecking(false);
                  }
                }}
              >
                {checking && <Spinner />} Where is this used?
              </Button>
              {usage && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {usage.length ? <>Used by: {usage.join(", ")}</> : "Not used by any content — safe to delete."}
                </p>
              )}
            </div>
            <Can perm="media.delete">
              <ConfirmAction
                title="Delete this file permanently?"
                description="The file is removed from storage. If any product, page or campaign still uses it, deletion is blocked."
                confirmLabel="Delete"
                destructive
                onConfirm={async () => {
                  await del.mutateAsync({ id: asset.id });
                  onClose();
                }}
                trigger={(open) => (
                  <Button size="sm" variant="outline" className="text-destructive" onClick={open}>
                    <Trash2 /> Delete
                  </Button>
                )}
              />
            </Can>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
