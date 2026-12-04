import { useId, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

/** Label + control + hint/error. Pass a render function to receive the generated input id. */
export function Field({
  label,
  hint,
  error,
  required,
  className,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  required?: boolean;
  className?: string;
  children: ReactNode | ((id: string) => ReactNode);
}) {
  const id = useId();
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id} className="text-[13px]">
        {label}
        {required && <span className="text-primary"> *</span>}
      </Label>
      {typeof children === "function" ? children(id) : children}
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

export function TextField(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: ReactNode;
  error?: string | null;
  required?: boolean;
  placeholder?: string;
  maxLength?: number;
  multiline?: boolean;
  rows?: number;
  type?: string;
  className?: string;
  disabled?: boolean;
  /** Offered as browser autocomplete suggestions; any other value can still be typed. */
  suggestions?: string[];
  onBlur?: () => void;
}) {
  return (
    <Field label={props.label} hint={props.hint} error={props.error} required={props.required} className={props.className}>
      {(id) =>
        props.multiline ? (
          <Textarea id={id} value={props.value} rows={props.rows ?? 4} maxLength={props.maxLength} placeholder={props.placeholder} disabled={props.disabled} onChange={(e) => props.onChange(e.target.value)} onBlur={props.onBlur} aria-invalid={!!props.error} />
        ) : (
          <>
            <Input id={id} type={props.type ?? "text"} value={props.value} maxLength={props.maxLength} placeholder={props.placeholder} disabled={props.disabled} onChange={(e) => props.onChange(e.target.value)} onBlur={props.onBlur} aria-invalid={!!props.error} list={props.suggestions?.length ? `${id}-list` : undefined} />
            {props.suggestions && props.suggestions.length > 0 && (
              <datalist id={`${id}-list`}>
                {props.suggestions.map((s) => <option key={s} value={s} />)}
              </datalist>
            )}
          </>
        )
      }
    </Field>
  );
}

/** Whole-rupee amount. Empty → null when `nullable`. */
export function MoneyField(props: { label: string; value: number | null; onChange: (v: number | null) => void; nullable?: boolean; hint?: ReactNode; error?: string | null; required?: boolean; className?: string }) {
  return (
    <Field label={props.label} hint={props.hint} error={props.error} required={props.required} className={props.className}>
      {(id) => (
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">LKR</span>
          <Input
            id={id}
            inputMode="numeric"
            className="pl-11 tabular"
            value={props.value ?? ""}
            placeholder={props.nullable ? "—" : "0"}
            onChange={(e) => {
              const raw = e.target.value.replace(/[^\d]/g, "");
              props.onChange(raw === "" ? (props.nullable ? null : 0) : Math.min(10_000_000, Number(raw)));
            }}
            aria-invalid={!!props.error}
          />
        </div>
      )}
    </Field>
  );
}

export function NumberField(props: { label: string; value: number | null; onChange: (v: number | null) => void; min?: number; max?: number; nullable?: boolean; placeholder?: string; hint?: ReactNode; error?: string | null; className?: string; suffix?: string }) {
  return (
    <Field label={props.label} hint={props.hint} error={props.error} className={props.className}>
      {(id) => (
        <div className="relative">
          <Input
            id={id}
            inputMode="numeric"
            className="tabular"
            value={props.value ?? ""}
            placeholder={props.placeholder ?? (props.nullable ? "No limit" : "0")}
            aria-invalid={!!props.error}
            onChange={(e) => {
              const raw = e.target.value.replace(/[^\d-]/g, "");
              if (raw === "" || raw === "-") return props.onChange(props.nullable ? null : 0);
              let n = Number(raw);
              if (props.min != null) n = Math.max(props.min, n);
              if (props.max != null) n = Math.min(props.max, n);
              props.onChange(n);
            }}
          />
          {props.suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{props.suffix}</span>}
        </div>
      )}
    </Field>
  );
}

export function SelectField<T extends string>(props: { label: string; value: T | ""; onChange: (v: T) => void; options: readonly { value: T; label: string }[]; placeholder?: string; hint?: ReactNode; error?: string | null; required?: boolean; className?: string; disabled?: boolean }) {
  return (
    <Field label={props.label} hint={props.hint} error={props.error} required={props.required} className={props.className}>
      {(id) => (
        <Select value={props.value || undefined} onValueChange={(v) => props.onChange(v as T)} disabled={props.disabled}>
          <SelectTrigger id={id} aria-invalid={!!props.error}>
            <SelectValue placeholder={props.placeholder ?? "Select…"} />
          </SelectTrigger>
          <SelectContent>
            {props.options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}

export function SwitchField({ label, description, checked, onChange, disabled }: { label: string; description?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 rounded-md border bg-card px-3 py-2.5">
      <div>
        <Label htmlFor={id} className="text-[13px]">
          {label}
        </Label>
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </div>
  );
}

/** Free-text chips (ingredients, notes, tags). Enter or comma adds; backspace removes. */
export function TagInput({ label, value, onChange, placeholder, hint, max = 20, suggestions }: { label: string; value: string[]; onChange: (v: string[]) => void; placeholder?: string; hint?: ReactNode; max?: number; suggestions?: string[] }) {
  const [draft, setDraft] = useState("");
  const add = (raw: string) => {
    const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
    const next = [...value];
    for (const p of parts) if (!next.some((x) => x.toLowerCase() === p.toLowerCase()) && next.length < max) next.push(p.slice(0, 80));
    onChange(next);
    setDraft("");
  };
  const unused = suggestions?.filter((s) => !value.includes(s)) ?? [];
  return (
    <Field label={label} hint={hint ?? `Press Enter or comma to add · ${value.length}/${max}`}>
      {(id) => (
        <div>
          <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1.5 focus-within:ring-1 focus-within:ring-ring">
            {value.map((t) => (
              <span key={t} className="inline-flex items-center gap-1 rounded bg-alice px-2 py-0.5 text-xs">
                {t}
                <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((x) => x !== t))} className="text-muted-foreground hover:text-foreground">
                  <X className="size-3" />
                </button>
              </span>
            ))}
            <input
              id={id}
              value={draft}
              placeholder={value.length ? "" : placeholder}
              onChange={(e) => (e.target.value.endsWith(",") ? add(e.target.value) : setDraft(e.target.value))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (draft.trim()) add(draft);
                } else if (e.key === "Backspace" && !draft && value.length) onChange(value.slice(0, -1));
              }}
              onBlur={() => draft.trim() && add(draft)}
              className="min-w-[8rem] flex-1 bg-transparent py-0.5 text-sm outline-none"
            />
          </div>
          {unused.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {unused.slice(0, 12).map((s) => (
                <button key={s} type="button" onClick={() => add(s)} className="rounded border border-dashed px-1.5 py-0.5 text-xs text-muted-foreground hover:border-primary hover:text-primary">
                  + {s}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </Field>
  );
}

/** datetime-local input bound to epoch millis (local time zone = Asia/Colombo for the business). */
export function DateTimeField({ label, value, onChange, hint, error, className }: { label: string; value: number | null; onChange: (v: number | null) => void; hint?: ReactNode; error?: string | null; className?: string }) {
  const toLocal = (ms: number) => {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      {(id) => (
        <div className="flex gap-2">
          <Input id={id} type="datetime-local" value={value != null ? toLocal(value) : ""} onChange={(e) => onChange(e.target.value ? new Date(e.target.value).getTime() : null)} />
          {value != null && (
            <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => onChange(null)}>
              Clear
            </button>
          )}
        </div>
      )}
    </Field>
  );
}

/** Small, consistent form grid. */
export function FormGrid({ children, cols = 2 }: { children: ReactNode; cols?: 1 | 2 | 3 }) {
  return <div className={cn("grid gap-4", cols === 2 && "sm:grid-cols-2", cols === 3 && "sm:grid-cols-3")}>{children}</div>;
}
