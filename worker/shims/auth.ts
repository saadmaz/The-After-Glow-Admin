/** The slice of firebase-admin/auth the team actions use, over the Identity Toolkit REST API (free). */
import { gfetch, identityBase } from "../google";

type User = { uid: string; email: string; disabled: boolean };
const toUser = (u: any): User => ({ uid: u.localId, email: u.email ?? "", disabled: u.disabled === true });

export const getAuth = () => ({
  async getUserByEmail(email: string): Promise<User> {
    const res = await gfetch(`${identityBase()}/accounts:lookup`, { body: { email: [email] } });
    if (!res.users?.length) throw Object.assign(new Error("There is no user record for that email."), { code: "auth/user-not-found" });
    return toUser(res.users[0]);
  },
  async createUser(p: { email: string; displayName?: string; emailVerified?: boolean }): Promise<User> {
    const res = await gfetch(`${identityBase()}/accounts`, { body: { email: p.email, displayName: p.displayName, emailVerified: p.emailVerified ?? false } });
    return { uid: res.localId, email: p.email, disabled: false };
  },
  async updateUser(uid: string, p: { disabled?: boolean }) {
    await gfetch(`${identityBase()}/accounts:update`, { body: { localId: uid, disableUser: p.disabled } });
  },
  async setCustomUserClaims(uid: string, claims: Record<string, unknown>) {
    await gfetch(`${identityBase()}/accounts:update`, { body: { localId: uid, customAttributes: JSON.stringify(claims) } });
  },
  async revokeRefreshTokens(uid: string) {
    await gfetch(`${identityBase()}/accounts:update`, { body: { localId: uid, validSince: String(Math.floor(Date.now() / 1000)) } });
  },
  async generatePasswordResetLink(email: string): Promise<string> {
    const res = await gfetch(`${identityBase()}/accounts:sendOobCode`, { body: { requestType: "PASSWORD_RESET", email, returnOobLink: true } });
    return res.oobLink;
  },
});
