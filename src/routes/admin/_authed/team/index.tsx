import { Fragment, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { collection, orderBy, query, where, limit } from "firebase/firestore";
import { Check, Copy, KeyRound, Minus, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { PERMISSIONS, ROLES, ROLE_DESCRIPTIONS, ROLE_LABELS, ROLE_PERMISSIONS, type Role } from "@shared/permissions";
import { teamInviteInput } from "@shared/schemas";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader, EmptyState, ErrorState, LoadingRows, Spinner } from "@/components/admin/page";
import { RequirePerm, Can } from "@/components/admin/gate";
import { FilterSelect, Pager, TableCard } from "@/components/admin/table";
import { SelectField, TextField } from "@/components/admin/fields";
import { StatusBadge } from "@/components/admin/status-badge";
import { ConfirmAction } from "@/components/admin/confirm";
import { useAdminAction } from "@/lib/api";
import { useSession } from "@/lib/auth";
import { db } from "@/lib/firebase";
import { fmtDate, useList, usePaged } from "@/lib/data";
import type { AdminUserDoc, AuditLogDoc } from "@/lib/types";

export const Route = createFileRoute("/admin/_authed/team/")({
  component: () => (
    <RequirePerm perm="team.manage">
      <TeamPage />
    </RequirePerm>
  ),
});

const ROLE_OPTIONS = ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }));

function TeamPage() {
  const [invite, setInvite] = useState(false);
  return (
    <div>
      <PageHeader
        title="Team and Permissions"
        description="Who can access the admin and what they can do. Roles are enforced by the server and database rules, not just this screen."
        actions={
          <Button onClick={() => setInvite(true)}>
            <UserPlus /> Invite team member
          </Button>
        }
      />
      <Tabs defaultValue="members">
        <TabsList className="mb-4">
          <TabsTrigger value="members">Members</TabsTrigger>
          <TabsTrigger value="roles">Roles & permissions</TabsTrigger>
          <Can perm="audit.read">
            <TabsTrigger value="audit">Audit log</TabsTrigger>
          </Can>
        </TabsList>
        <TabsContent value="members">
          <Members />
        </TabsContent>
        <TabsContent value="roles">
          <RolesMatrix />
        </TabsContent>
        <Can perm="audit.read">
          <TabsContent value="audit">
            <AuditLog />
          </TabsContent>
        </Can>
      </Tabs>
      {invite && <InviteDialog onClose={() => setInvite(false)} />}
    </div>
  );
}

function LinkDialog({ title, link, onClose, children }: { title: string; link: string; onClose: () => void; children?: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {children}
        <p className="text-sm text-muted-foreground">
          Send this one-time link privately (e.g. WhatsApp direct message). It lets the person set their password. Don't post it in group chats — anyone with the link can set the password.
        </p>
        <div className="flex gap-2">
          <input readOnly value={link} className="h-9 min-w-0 flex-1 rounded-md border bg-muted px-2 font-mono text-xs" onFocus={(e) => e.target.select()} aria-label="Password setup link" />
          <Button
            variant="outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link);
                setCopied(true);
              } catch {
                toast.error("Couldn't copy — select the link and copy it manually.");
              }
            }}
          >
            {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
          </Button>
        </div>
        <div className="flex justify-end">
          <Button onClick={onClose}>Done</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function InviteDialog({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ email: "", displayName: "", role: "order_manager" as Role });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [link, setLink] = useState<string | null>(null);
  const invite = useAdminAction<typeof form, { uid: string; link: string }>("team.invite", { success: "Team member invited", invalidate: [["adminUsers"]] });
  if (link)
    return (
      <LinkDialog title="Invitation ready" link={link} onClose={onClose}>
        <p className="text-sm">
          <strong>{form.email}</strong> can now sign in as <strong>{ROLE_LABELS[form.role]}</strong> after setting a password.
        </p>
      </LinkDialog>
    );
  return (
    <Dialog open onOpenChange={(o) => !o && !invite.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite team member</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <TextField label="Full name" required value={form.displayName} onChange={(v) => setForm((f) => ({ ...f, displayName: v }))} maxLength={80} error={errors["displayName"]} />
          <TextField label="Email" type="email" required value={form.email} onChange={(v) => setForm((f) => ({ ...f, email: v }))} maxLength={200} error={errors["email"]} />
          <SelectField label="Role" value={form.role} onChange={(v) => setForm((f) => ({ ...f, role: v }))} options={ROLE_OPTIONS} hint={ROLE_DESCRIPTIONS[form.role]} />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={invite.isPending}>
            Cancel
          </Button>
          <Button
            disabled={invite.isPending}
            onClick={async () => {
              const r = teamInviteInput.safeParse(form);
              if (!r.success) {
                const e: Record<string, string> = {};
                for (const i of r.error.issues) e[i.path.join(".")] ??= i.message;
                return setErrors(e);
              }
              setErrors({});
              const out = await invite.mutateAsync(r.data);
              setLink(out.link);
            }}
          >
            {invite.isPending && <Spinner />} Send invite
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Members() {
  const me = useSession();
  const list = useList<AdminUserDoc>(["adminUsers", "all"], query(collection(db, "adminUsers"), orderBy("email"), limit(200)));
  const [link, setLink] = useState<{ email: string; link: string } | null>(null);
  const setRole = useAdminAction<{ uid: string; role: Role }>("team.setRole", { success: "Role updated — it applies at their next action", invalidate: [["adminUsers"]] });
  const setDisabled = useAdminAction<{ uid: string; disabled: boolean }>("team.setDisabled", { success: "Access updated", invalidate: [["adminUsers"]] });
  const reset = useAdminAction<{ uid: string }, { link: string }>("team.resetLink", { success: false });

  return (
    <TableCard>
      {list.isLoading ? (
        <LoadingRows />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.length ? (
        <EmptyState title="No team members" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Member</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Last sign-in</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.data.map((u) => {
              const self = u.id === me.user.uid;
              return (
                <TableRow key={u.id}>
                  <TableCell>
                    <p className="font-medium">
                      {u.displayName || "—"} {self && <span className="text-xs text-muted-foreground">(you)</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">{u.email}</p>
                  </TableCell>
                  <TableCell>
                    {self ? (
                      <StatusBadge status="role" tone="primary" label={ROLE_LABELS[u.role]} />
                    ) : (
                      <select
                        aria-label={`Role for ${u.email}`}
                        value={u.role}
                        disabled={setRole.isPending || u.disabled}
                        onChange={(e) => setRole.mutate({ uid: u.id, role: e.target.value as Role })}
                        className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                      >
                        {ROLE_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm">{u.lastLoginAt ? fmtDate(u.lastLoginAt, true) : <span className="text-muted-foreground">Never</span>}</TableCell>
                  <TableCell>{u.disabled ? <StatusBadge status="disabled" /> : <StatusBadge status="active" />}</TableCell>
                  <TableCell className="text-right">
                    {!self && (
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={reset.isPending || u.disabled}
                          onClick={async () => setLink({ email: u.email, link: (await reset.mutateAsync({ uid: u.id })).link })}
                        >
                          <KeyRound /> Password link
                        </Button>
                        <ConfirmAction
                          title={u.disabled ? `Re-enable ${u.email}?` : `Disable ${u.email}?`}
                          description={u.disabled ? "They'll be able to sign in again with their current role." : "They'll be signed out and blocked from the admin immediately."}
                          confirmLabel={u.disabled ? "Re-enable" : "Disable"}
                          destructive={!u.disabled}
                          onConfirm={() => setDisabled.mutateAsync({ uid: u.id, disabled: !u.disabled })}
                          trigger={(open) => (
                            <Button size="sm" variant="ghost" className={u.disabled ? "" : "text-destructive"} onClick={open}>
                              {u.disabled ? "Enable" : "Disable"}
                            </Button>
                          )}
                        />
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {link && <LinkDialog title={`Password link for ${link.email}`} link={link.link} onClose={() => setLink(null)} />}
    </TableCard>
  );
}

function RolesMatrix() {
  const groups = [...new Set(PERMISSIONS.map((p) => p.split(".")[0]!))];
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {ROLES.map((r) => (
          <div key={r} className="rounded-lg border bg-card p-4">
            <p className="font-medium">{ROLE_LABELS[r]}</p>
            <p className="mt-1 text-sm text-muted-foreground">{ROLE_DESCRIPTIONS[r]}</p>
          </div>
        ))}
      </div>
      <TableCard>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Permission</TableHead>
              {ROLES.map((r) => (
                <TableHead key={r} className="text-center text-xs">
                  {ROLE_LABELS[r]}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {groups.map((g) => (
              <Fragment key={g}>
                <TableRow className="bg-alice/60 hover:bg-alice/60">
                  <TableCell colSpan={ROLES.length + 1} className="eyebrow py-1.5 text-muted-foreground">
                    {g}
                  </TableCell>
                </TableRow>
                {PERMISSIONS.filter((p) => p.startsWith(`${g}.`)).map((p) => (
                  <TableRow key={p}>
                    <TableCell className="font-mono text-xs">{p}</TableCell>
                    {ROLES.map((r) => (
                      <TableCell key={r} className="text-center">
                        {ROLE_PERMISSIONS[r].includes(p) ? <Check className="mx-auto size-4 text-success" aria-label="Allowed" /> : <Minus className="mx-auto size-4 text-muted-foreground/40" aria-label="Not allowed" />}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </TableCard>
    </div>
  );
}

const TARGET_TYPES = ["product", "category", "collection", "order", "content", "banner", "article", "review", "discount", "giftBox", "subscriber", "media", "settings", "adminUser"];

function AuditLog() {
  const [type, setType] = useState("");
  const col = collection(db, "adminAuditLogs");
  const paged = usePaged<AuditLogDoc>(["audit", type], type ? query(col, where("targetType", "==", type), orderBy("createdAt", "desc")) : query(col, orderBy("createdAt", "desc")), 30);
  return (
    <TableCard
      toolbar={
        <>
          <FilterSelect label="Target type" value={type} onChange={setType} options={[{ value: "", label: "All activity" }, ...TARGET_TYPES.map((t) => ({ value: t, label: t }))]} />
          <span className="text-xs text-muted-foreground">Audit entries are written by the server and can't be edited or deleted.</span>
        </>
      }
      footer={paged.rows.length > 0 && <Pager page={paged.page} hasMore={paged.hasMore} onPrev={paged.prev} onNext={paged.next} count={paged.rows.length} loading={paged.isFetching} />}
    >
      {paged.isLoading ? (
        <LoadingRows />
      ) : paged.isError ? (
        <ErrorState error={paged.error} onRetry={() => paged.refetch()} />
      ) : paged.rows.length === 0 ? (
        <EmptyState title="No activity recorded" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Who</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Summary</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paged.rows.map((l) => (
              <TableRow key={l.id} className="align-top">
                <TableCell className="whitespace-nowrap text-xs">{fmtDate(l.createdAt, true)}</TableCell>
                <TableCell className="text-xs">
                  <p>{l.actorEmail}</p>
                  <p className="text-muted-foreground">{ROLE_LABELS[l.actorRole as Role] ?? l.actorRole}</p>
                </TableCell>
                <TableCell className="font-mono text-xs">{l.action}</TableCell>
                <TableCell className="text-sm">
                  {l.summary}
                  {l.changes && (
                    <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                      {Object.entries(l.changes).map(([k, c]) => (
                        <li key={k}>
                          <span className="font-medium">{k}</span>: {short(c.from)} → {short(c.to)}
                        </li>
                      ))}
                    </ul>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </TableCard>
  );
}

function short(v: unknown) {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s && s.length > 80 ? `${s.slice(0, 77)}…` : (s ?? "—");
}
