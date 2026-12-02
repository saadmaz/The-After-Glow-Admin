import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { onIdTokenChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail, type User } from "firebase/auth";
import { clearIndexedDbPersistence, doc, onSnapshot, terminate } from "firebase/firestore";
import { isRole, type Permission, type Role } from "@shared/permissions";
import { auth, db } from "./firebase";
import { callAdmin } from "./api";

export type AdminSession = {
  user: User;
  role: Role;
  perms: Permission[];
  displayName: string;
};

type AuthState = {
  status: "loading" | "signed-out" | "not-admin" | "ready";
  session: AdminSession | null;
  user: User | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  can: (p: Permission) => boolean;
};

const Ctx = createContext<AuthState | null>(null);

/** Admin sessions end after this long without interaction. */
const IDLE_MS = 30 * 60 * 1000;

/**
 * Signs out AND wipes the offline Firestore cache, which holds customer names, phones and addresses.
 * Without this, that data would stay in IndexedDB on a shared computer after sign-out. `terminate`
 * makes the Firestore instance unusable, so the page reloads into a fresh one.
 */
async function endSession() {
  await signOut(auth).catch(() => undefined);
  try {
    await terminate(db);
    await clearIndexedDbPersistence(db);
  } catch {
    // Another tab still holds the cache open; it is cleared when that tab signs out too.
  }
  window.location.assign("/admin/login");
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<AdminSession | null>(null);
  const [status, setStatus] = useState<AuthState["status"]>("loading");
  const touched = useRef<string | null>(null);

  useEffect(
    () =>
      onIdTokenChanged(auth, async (u) => {
        setUser(u);
        if (!u) {
          setSession(null);
          setStatus("signed-out");
          return;
        }
        const token = await u.getIdTokenResult();
        const c = token.claims;
        if (c["admin"] !== true || !isRole(c["role"]) || !Array.isArray(c["perms"])) {
          setSession(null);
          setStatus("not-admin");
          return;
        }
        setSession({ user: u, role: c["role"], perms: c["perms"] as Permission[], displayName: u.displayName || u.email || "Admin" });
        setStatus("ready");
        if (touched.current !== u.uid) {
          touched.current = u.uid;
          callAdmin("session.touch", {}).catch(() => undefined);
        }
      }),
    [],
  );

  // When a Super Admin changes this user's role, the adminUsers doc changes → refresh the token
  // so new claims apply immediately (the server already enforces the new role regardless).
  useEffect(() => {
    if (!user || status !== "ready") return;
    let firstSnapshot = true;
    return onSnapshot(
      doc(db, "adminUsers", user.uid),
      (s) => {
        if (firstSnapshot) {
          firstSnapshot = false;
          return;
        }
        if (s.get("disabled") === true) void endSession();
        else void user.getIdToken(true);
      },
      () => undefined,
    );
  }, [user, status]);

  // Idle timeout.
  useEffect(() => {
    if (status !== "ready") return;
    let timer = window.setTimeout(() => void endSession(), IDLE_MS);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void endSession(), IDLE_MS);
    };
    const events = ["mousedown", "keydown", "scroll", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [status]);

  const value = useMemo<AuthState>(
    () => ({
      status,
      session,
      user,
      signIn: async (email, password) => {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      },
      signOut: endSession,
      resetPassword: (email) => sendPasswordResetEmail(auth, email.trim()),
      can: (p) => !!session?.perms.includes(p),
    }),
    [status, session, user],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}

export function useSession(): AdminSession {
  const s = useAuth().session;
  if (!s) throw new Error("useSession requires a signed-in admin");
  return s;
}
