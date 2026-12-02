import { useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Spinner } from "./page";

/**
 * Confirmation for destructive or irreversible actions. Optionally asks for a reason (stored in the
 * audit log / order history).
 */
export function ConfirmAction({
  trigger,
  title,
  description,
  confirmLabel = "Confirm",
  destructive,
  reason,
  onConfirm,
}: {
  trigger: (open: () => void) => ReactNode;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  reason?: { label: string; required?: boolean };
  onConfirm: (reason: string | null) => Promise<unknown> | void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const blocked = !!reason?.required && !text.trim();
  return (
    <>
      {trigger(() => {
        setText("");
        setOpen(true);
      })}
      <AlertDialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            {description && <AlertDialogDescription asChild><div>{description}</div></AlertDialogDescription>}
          </AlertDialogHeader>
          {reason && (
            <div className="space-y-1.5">
              <Label htmlFor="confirm-reason">
                {reason.label}
                {reason.required ? " *" : " (optional)"}
              </Label>
              <Textarea id="confirm-reason" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} rows={3} />
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <Button
              variant={destructive ? "destructive" : "default"}
              disabled={busy || blocked}
              onClick={async () => {
                setBusy(true);
                try {
                  await onConfirm(text.trim() || null);
                  setOpen(false);
                } catch {
                  /* error toast shown by the mutation */
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy && <Spinner />}
              {confirmLabel}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
