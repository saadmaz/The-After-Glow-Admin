import { useState, type FormEvent } from "react";
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/admin/page";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/api";
import { firebaseConfigured } from "@/lib/firebase";

export const Route = createFileRoute("/admin/login")({
  // Only redirect back into the admin, and never to the login page itself (that would nest redirects).
  validateSearch: (s: Record<string, unknown>): { redirect?: string } => ({
    redirect:
      typeof s["redirect"] === "string" && s["redirect"].startsWith("/admin") && !s["redirect"].startsWith("/admin/login")
        ? s["redirect"]
        : undefined,
  }),
  component: Login,
});

function Login() {
  const { status, signIn, resetPassword } = useAuth();
  const { redirect } = Route.useSearch();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (status === "ready") return <Navigate to={redirect ?? "/admin"} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen bg-alice lg:grid-cols-2">
      <div className="hidden flex-col justify-between bg-ink p-12 text-white lg:flex">
        <p className="font-serif text-2xl tracking-[0.25em]">THE AFTER GLOW</p>
        <div>
          <p className="font-serif text-5xl leading-tight">
            Run the shop,
            <br />
            <em className="text-[#e7a3b5]">beautifully.</em>
          </p>
          <p className="mt-4 max-w-sm text-sm text-white/70">Products, orders, content and customers — one place to manage The After Glow.</p>
        </div>
        <p className="text-xs text-white/50">Authorised staff only. Activity is logged.</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm rounded-xl border bg-card p-8 shadow-sm">
          <p className="font-serif text-xl tracking-[0.2em] lg:hidden">THE AFTER GLOW</p>
          <h1 className="mt-2 text-xl font-semibold">Sign in to Admin</h1>
          <p className="mt-1 text-sm text-muted-foreground">Use the email your Super Admin invited.</p>
          {!firebaseConfigured && <p className="mt-4 rounded bg-warning/10 p-2 text-xs text-warning">Firebase is not configured. Copy .env.example to .env.local.</p>}
          <div className="mt-6 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email">Email</Label>
              <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                <button
                  type="button"
                  className="text-xs text-primary hover:underline"
                  onClick={async () => {
                    if (!email) return setError("Enter your email first, then choose “Forgot password”.");
                    await resetPassword(email).catch(() => undefined);
                    // Same message whether or not the account exists.
                    setNotice("If that email has an account, a reset link is on its way.");
                  }}
                >
                  Forgot password?
                </button>
              </div>
              <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {notice && <p className="text-sm text-success">{notice}</p>}
            <Button type="submit" className="w-full" disabled={busy || status === "loading"}>
              {busy && <Spinner />} Sign in
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
