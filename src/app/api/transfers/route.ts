import { db } from "@/db";
import { transfers, financialAccounts, entities } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { getSessionUser, canWrite, isAdmin, audit } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { n } from "@/lib/finance";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const me = await getSessionUser();
  if (!me) return Response.json({ error: "Não autenticado" }, { status: 401 });
  if (!can(me, "finance.read")) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const url = new URL(req.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  let rows = await db.select().from(transfers).orderBy(desc(transfers.date), desc(transfers.id)).limit(1000);
  if (from) rows = rows.filter((r) => r.date >= from);
  if (to) rows = rows.filter((r) => r.date <= to);
  const [accs, ents] = await Promise.all([db.select().from(financialAccounts), db.select().from(entities)]);
  const accMap = new Map(accs.map((a) => [a.id, a]));
  const entMap = new Map(ents.map((e) => [e.id, e]));
  return Response.json({
    transfers: rows.map((t) => ({
      ...t,
      amountNum: n(t.amount),
      fromName: accMap.get(t.fromAccountId)?.name ?? "—",
      toName: accMap.get(t.toAccountId)?.name ?? "—",
      entityName: t.entityId ? entMap.get(t.entityId)?.shortName ?? null : null,
    })),
  });
}

export async function POST(req: Request) {
  const me = await getSessionUser();
  if (!me || !canWrite(me.role)) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const amount = Number(body.amount);
  if (!body.date || !body.fromAccountId || !body.toAccountId || !Number.isFinite(amount) || amount <= 0)
    return Response.json({ error: "Preencha data, origem, destino e valor." }, { status: 400 });
  if (Number(body.fromAccountId) === Number(body.toAccountId))
    return Response.json({ error: "Origem e destino devem ser diferentes." }, { status: 400 });
  const [r] = await db.insert(transfers).values({
    date: body.date,
    fromAccountId: Number(body.fromAccountId),
    toAccountId: Number(body.toAccountId),
    amount: String(amount),
    description: body.description || "Transferência entre contas",
    entityId: body.entityId || null,
    createdBy: me.id,
  }).returning();
  await audit(me.id, "create", "transfers", r.id, null, r);
  return Response.json(r);
}

export async function DELETE(req: Request) {
  const me = await getSessionUser();
  if (!me || !isAdmin(me.role)) return Response.json({ error: "Apenas administradores." }, { status: 403 });
  const url = new URL(req.url);
  const id = Number(url.searchParams.get("id"));
  if (!id) return Response.json({ error: "ID inválido" }, { status: 400 });
  const old = await db.select().from(transfers).where(eq(transfers.id, id)).limit(1);
  await db.delete(transfers).where(eq(transfers.id, id));
  await audit(me.id, "delete", "transfers", id, old[0], null);
  return Response.json({ ok: true });
}
