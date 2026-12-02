import type { ReactNode } from "react";
import { ShieldAlert } from "lucide-react";
import type { Permission } from "@shared/permissions";
import { useAuth } from "@/lib/auth";

/**
 * Route-level permission gate. UX only — Firestore rules and the `admin` function enforce the same
 * permission server-side.
 */
export function RequirePerm({ perm, children }: { perm: Permission; children: ReactNode }) {
  const { can } = useAuth();
  if (can(perm)) return <>{children}</>;
  return (
    <div className="grid min-h-[50vh] place-items-center text-center">
      <div>
        <div className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-alice text-primary">
          <ShieldAlert className="size-6" />
        </div>
        <h1 className="text-lg font-semibold">You don't have access to this area</h1>
        <p className="mt-1 text-sm text-muted-foreground">Ask a Super Admin if you need it for your work.</p>
      </div>
    </div>
  );
}

/** Renders children only when the admin holds the permission (for buttons/actions). */
export function Can({ perm, children, fallback = null }: { perm: Permission; children: ReactNode; fallback?: ReactNode }) {
  return useAuth().can(perm) ? <>{children}</> : <>{fallback}</>;
}
