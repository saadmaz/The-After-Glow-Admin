import { useEffect, useRef } from "react";
import { createFileRoute, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { ShieldX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AdminShell } from "@/components/admin/shell";
import { PageLoading } from "@/components/admin/page";
import { useAuth } from "@/lib/auth";

export const Route = createFileRoute("/admin/_authed")({
  component: AuthedLayout,
});

function AuthedLayout() {
  const { status, signOut, user } = useAuth();
  const navigate = useNavigate();
  const href = useRouterState({ select: (s) => s.location.href });
  // Remember the page the admin was on. While the router moves to /admin/login this layout can still render
  // with the new location, so reading `href` at that point would make the login page redirect to itself.
  const lastHref = useRef(href);
  if (status !== "signed-out") lastHref.current = href;

  // Navigate once per sign-out, not on every render (a <Navigate> here re-fired with a growing redirect).
  useEffect(() => {
    if (status === "signed-out") void navigate({ to: "/admin/login", search: { redirect: lastHref.current }, replace: true });
  }, [status, navigate]);

  if (status === "loading" || status === "signed-out") return <PageLoading />;
  if (status === "not-admin")
    return (
      <div className="grid min-h-screen place-items-center px-4 text-center">
        <div className="max-w-sm">
          <div className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-destructive/10 text-destructive">
            <ShieldX className="size-6" />
          </div>
          <h1 className="text-lg font-semibold">No admin access</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {user?.email} is not an administrator of The After Glow. If you were just invited, sign out and sign in again.
          </p>
          <Button className="mt-5" variant="outline" onClick={() => void signOut()}>
            Sign out
          </Button>
        </div>
      </div>
    );
  return (
    <AdminShell>
      <Outlet />
    </AdminShell>
  );
}
