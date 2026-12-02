import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { DEFAULT_COURIER_TEMPLATES, type CourierTemplate } from "@shared/courier";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SelectField } from "@/components/admin/fields";
import { Spinner } from "@/components/admin/page";
import { downloadText, useAdminAction } from "@/lib/api";
import { useDocument } from "@/lib/data";
import type { PrivateSettingsDoc } from "@/lib/types";

type ExportResult = { csv: string; filename: string; count: number; skipped: string[] };

/** Choose a courier template and download a CSV for the selected orders. No live courier API. */
export function CourierExportDialog({ open, onOpenChange, orderIds, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; orderIds: string[]; onDone?: () => void }) {
  const settings = useDocument<PrivateSettingsDoc>("settings/private", { enabled: open });
  const templates: CourierTemplate[] = settings.data?.couriers?.length ? settings.data.couriers : DEFAULT_COURIER_TEMPLATES;
  const [templateId, setTemplateId] = useState("");
  const [mark, setMark] = useState(true);
  const [result, setResult] = useState<ExportResult | null>(null);
  useEffect(() => {
    if (open) setResult(null);
  }, [open]);
  useEffect(() => {
    if (!templateId && templates[0]) setTemplateId(templates[0].id);
  }, [templates, templateId]);
  const m = useAdminAction<{ orderIds: string[]; templateId: string; markCourier: boolean }, ExportResult>("orders.export", {
    success: (r) => `Exported ${r.count} order(s)`,
    invalidate: [["orders"]],
  });
  const template = templates.find((t) => t.id === templateId);
  return (
    <Dialog open={open} onOpenChange={(o) => !m.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Export for courier</DialogTitle>
          <DialogDescription>
            Downloads a CSV of {orderIds.length} selected order(s) for bulk upload to the courier's portal. Cancelled, returned and delivered orders are skipped.
          </DialogDescription>
        </DialogHeader>
        {result ? (
          <div className="space-y-2 text-sm">
            <p>
              <strong>{result.count}</strong> order(s) exported to <code className="text-xs">{result.filename}</code>.
            </p>
            {result.skipped.length > 0 && <p className="text-warning">Skipped (closed orders): {result.skipped.join(", ")}</p>}
            <Button variant="outline" size="sm" onClick={() => downloadText(result.filename, result.csv)}><Download /> Download again</Button>
          </div>
        ) : (
          <div className="space-y-4">
            <SelectField label="Courier" value={templateId} onChange={setTemplateId} options={templates.map((t) => ({ value: t.id, label: t.name }))} />
            {template && (
              <p className="text-xs text-muted-foreground">
                Columns: {template.columns.map((c) => c.header).join(", ")}. Templates are configured in Business Settings — check them against the courier's current upload format.
              </p>
            )}
            <div className="flex items-center gap-2">
              <Checkbox id="mark-courier" checked={mark} onCheckedChange={(v) => setMark(v === true)} />
              <Label htmlFor="mark-courier" className="text-sm font-normal">Record these orders as handed to {template?.name ?? "this courier"}</Label>
            </div>
          </div>
        )}
        <DialogFooter>
          {result ? (
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={m.isPending}>Cancel</Button>
              <Button
                disabled={!templateId || m.isPending || orderIds.length === 0}
                onClick={async () => {
                  const r = await m.mutateAsync({ orderIds, templateId, markCourier: mark });
                  downloadText(r.filename, r.csv);
                  setResult(r);
                  onDone?.();
                }}
              >
                {m.isPending ? <Spinner /> : <Download />} Export CSV
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
