import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { createSession, destroySession, getSessionUser, hashPassword, verifyPassword, audit } from "@/lib/auth";
import { ensureSeeded } from "@/lib/seed";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "me";
  if (action === "me") {
    await ensureSeeded().catch(() => {});
    const u = await getSessionUser();
    if (!u) return Response.json({ user: null }, { status: 401 });
    return Response.json({ user: u });
  }
  return Response.json({ error: "ação inválida" }, { status: 400 });
}

export async function POST(req: Request) {
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "login";
  await ensureSeeded().catch(() => {});

  if (action === "login") {
    const body = await req.json().catch(() => ({}));
    const { username, password } = body as { username?: string; password?: string };
    if (!username || !password)
      return Response.json({ error: "Informe usuário e senha." }, { status: 400 });
    const rows = await db.select().from(users).where(eq(users.username, username.trim())).limit(1);
    const u = rows[0];
    if (!u || !u.active || !verifyPassword(password, u.passwordHash)) {
      return Response.json({ error: "Usuário ou senha inválidos." }, { status: 401 });
    }
    await createSession(u.id);
    await audit(u.id, "login", "users", u.id);
    return Response.json({ user: { id: u.id, name: u.name, username: u.username, role: u.role } });
  }

  if (action === "logout") {
    await destroySession();
    return Response.json({ ok: true });
  }

  if (action === "change-password") {
    const u = await getSessionUser();
    if (!u) return Response.json({ error: "Não autenticado" }, { status: 401 });
    const body = await req.json().catch(() => ({}));
    const { current, next } = body as { current?: string; next?: string };
    if (!current || !next || next.length < 4)
      return Response.json({ error: "Nova senha deve ter ao menos 4 caracteres." }, { status: 400 });
    const rows = await db.select().from(users).where(eq(users.id, u.id)).limit(1);
    const full = rows[0];
    if (!full || !verifyPassword(current, full.passwordHash))
      return Response.json({ error: "Senha atual incorreta." }, { status: 400 });
    await db.update(users).set({ passwordHash: hashPassword(next) }).where(eq(users.id, u.id));
    await audit(u.id, "change-password", "users", u.id);
    return Response.json({ ok: true });
  }

  return Response.json({ error: "ação inválida" }, { status: 400 });
}
