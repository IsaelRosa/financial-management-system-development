import { createHash, randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { db } from "@/db";
import { sessions, users, auditLogs } from "@/db/schema";
import { eq } from "drizzle-orm";
import { can, type Permission } from "./permissions";

const COOKIE = "ime_session";

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [salt, hash] = stored.split(":");
    if (!salt || !hash) return false;
    const test = scryptSync(password, salt, 64);
    const expected = Buffer.from(hash, "hex");
    if (test.length !== expected.length) return false;
    return timingSafeEqual(test, expected);
  } catch {
    return false;
  }
}

export function newToken(): string {
  return createHash("sha256").update(randomBytes(48)).digest("hex");
}

export async function createSession(userId: number): Promise<string> {
  const token = newToken();
  const expires = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7);
  await db.insert(sessions).values({ userId, token, expiresAt: expires });
  const jar = await cookies();
  jar.set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    expires,
  });
  return token;
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) {
    try {
      await db.delete(sessions).where(eq(sessions.token, token));
    } catch {}
  }
  jar.set(COOKIE, "", { path: "/", expires: new Date(0) });
}

export async function getSessionUser() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (!token) return null;
  const rows = await db.select().from(sessions).where(eq(sessions.token, token)).limit(1);
  const s = rows[0];
  if (!s) return null;
  if (new Date(s.expiresAt).getTime() < Date.now()) {
    await db.delete(sessions).where(eq(sessions.token, token));
    return null;
  }
  const urows = await db.select().from(users).where(eq(users.id, s.userId)).limit(1);
  const u = urows[0];
  if (!u || !u.active) return null;
  return { id: u.id, name: u.name, username: u.username, role: u.role, cashOutAllowed: u.cashOutAllowed };
}

export type SessionUser = { id: number; name: string; username: string; role: string | null; cashOutAllowed?: boolean };

/**
 * Exige usuário autenticado com a permissão informada.
 * Retorna o usuário ou uma Response 401/403 pronta para ser devolvida pela rota.
 */
export async function requirePermission(perm: Permission): Promise<SessionUser | Response> {
  const me = await getSessionUser();
  if (!me) return Response.json({ error: "Não autenticado" }, { status: 401 });
  if (!can(me, perm)) return Response.json({ error: "Sem permissão para esta operação." }, { status: 403 });
  return me;
}

export function canWrite(role?: string | null): boolean {
  return role === "admin" || role === "financeiro";
}

export function isAdmin(role?: string | null): boolean {
  return role === "admin";
}

export async function audit(
  userId: number | null,
  action: string,
  tableName?: string,
  recordId?: number | null,
  oldData?: unknown,
  newData?: unknown,
  justification?: string | null
) {
  try {
    await db.insert(auditLogs).values(auditRow(userId, action, tableName, recordId, oldData, newData, justification));
  } catch {}
}

/** Monta o registro de auditoria (para inserir dentro de uma transação de banco). */
export function auditRow(
  userId: number | null,
  action: string,
  tableName?: string,
  recordId?: number | null,
  oldData?: unknown,
  newData?: unknown,
  justification?: string | null
) {
  return {
    userId,
    action,
    tableName: tableName ?? null,
    recordId: recordId ?? null,
    oldData: oldData ? JSON.stringify(oldData).slice(0, 8000) : null,
    newData: newData ? JSON.stringify(newData).slice(0, 8000) : null,
    justification: justification ?? null,
    // Instante explícito (UTC) — não depende do fuso configurado no PostgreSQL.
    createdAt: new Date(),
  };
}
