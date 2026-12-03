import { db } from "@/db";
import { transactions, transfers, financialAccounts, cashClosings, cashSessions } from "@/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { getSessionUser, canWrite, audit } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { n } from "@/lib/finance";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const me = await getSessionUser();
  if (!me) return Response.json({ error: "Não autenticado" }, { status: 401 });
  if (!can(me, "finance.read")) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const url = new URL(req.url);
  const year = Number(url.searchParams.get("year") ?? new Date().getFullYear());
  const month = Number(url.searchParams.get("month") ?? new Date().getMonth() + 1);
  const accountId = url.searchParams.get("accountId") ? Number(url.searchParams.get("accountId")) : null;

  const accs = await db.select().from(financialAccounts);
  const caixaAccs = accs.filter((a) => a.type === "caixa");
  const targetIds = accountId ? [accountId] : caixaAccs.map((a) => a.id);

  const txs = await db.select().from(transactions).where(eq(transactions.status, "ativo"));
  const trs = await db.select().from(transfers);
  const clos = await db.select().from(cashClosings).orderBy(desc(cashClosings.date));

  const inScope = (id: number) => targetIds.includes(id);
  const dOf = (s: string) => new Date(s + "T12:00:00");

  // opening = initial + all before month
  let abertura = accs.filter((a) => inScope(a.id)).reduce((a, b) => a + n(b.initialBalance), 0);
  for (const t of txs) {
    if (!inScope(t.financialAccountId)) continue;
    const d = dOf(t.date);
    if (d.getFullYear() < year || (d.getFullYear() === year && d.getMonth() + 1 < month)) {
      abertura += t.type === "entrada" ? n(t.amount) : -n(t.amount);
    }
  }
  for (const tr of trs) {
    const d = dOf(tr.date);
    if (d.getFullYear() < year || (d.getFullYear() === year && d.getMonth() + 1 < month)) {
      if (inScope(tr.toAccountId)) abertura += n(tr.amount);
      if (inScope(tr.fromAccountId)) abertura -= n(tr.amount);
    }
  }

  const monthTx = txs.filter((t) => {
    if (!inScope(t.financialAccountId)) return false;
    const d = dOf(t.date);
    return d.getFullYear() === year && d.getMonth() + 1 === month;
  });
  const monthTr = trs.filter((t) => {
    const d = dOf(t.date);
    if (!(d.getFullYear() === year && d.getMonth() + 1 === month)) return false;
    return inScope(t.fromAccountId) || inScope(t.toAccountId);
  });

  const entradas = monthTx.filter((t) => t.type === "entrada").reduce((a, t) => a + n(t.amount), 0);
  const saidas = monthTx.filter((t) => t.type === "saida").reduce((a, t) => a + n(t.amount), 0);
  const trIn = monthTr.filter((t) => inScope(t.toAccountId) && !inScope(t.fromAccountId)).reduce((a, t) => a + n(t.amount), 0);
  const trOut = monthTr.filter((t) => inScope(t.fromAccountId) && !inScope(t.toAccountId)).reduce((a, t) => a + n(t.amount), 0);
  const fechamento = abertura + entradas - saidas + trIn - trOut;

  // daily
  const daysInMonth = new Date(year, month, 0).getDate();
  const daily: { dia: number; data: string; entradas: number; saidas: number; saldo: number }[] = [];
  let run = abertura;
  for (let d = 1; d <= daysInMonth; d++) {
    const key = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const e = monthTx.filter((t) => t.date === key && t.type === "entrada").reduce((a, t) => a + n(t.amount), 0);
    const s = monthTx.filter((t) => t.date === key && t.type === "saida").reduce((a, t) => a + n(t.amount), 0);
    const tin = monthTr.filter((t) => t.date === key && inScope(t.toAccountId) && !inScope(t.fromAccountId)).reduce((a, t) => a + n(t.amount), 0);
    const tout = monthTr.filter((t) => t.date === key && inScope(t.fromAccountId) && !inScope(t.toAccountId)).reduce((a, t) => a + n(t.amount), 0);
    run += e - s + tin - tout;
    daily.push({ dia: d, data: key, entradas: e + tin, saidas: s + tout, saldo: run });
  }

  const closFiltered = clos.filter((c) => {
    if (accountId && c.financialAccountId !== accountId) return false;
    if (!inScope(c.financialAccountId)) return false;
    const d = dOf(c.date);
    return d.getFullYear() === year && d.getMonth() + 1 === month;
  });

  return Response.json({
    abertura,
    entradas: entradas + trIn,
    saidas: saidas + trOut,
    fechamento,
    daily,
    movements: [...monthTx].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id)),
    transfers: monthTr,
    closings: closFiltered.map((c) => ({ ...c, systemNum: n(c.systemBalance), countedNum: n(c.countedValue), diffNum: n(c.difference) })),
    caixaAccounts: caixaAccs,
  });
}

export async function POST(req: Request) {
  const me = await getSessionUser();
  if (!me || !canWrite(me.role)) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  if (!body.date || !body.financialAccountId || body.countedValue === undefined)
    return Response.json({ error: "Informe data, conta caixa e valor contado." }, { status: 400 });
  const counted = Number(body.countedValue);
  const system = Number(body.systemBalance ?? 0);
  const diff = counted - system;
  // upsert by date+account
  const existing = await db.select().from(cashClosings).where(and(eq(cashClosings.date, body.date), eq(cashClosings.financialAccountId, Number(body.financialAccountId)))).limit(1);
  // Fechamentos feitos pelo módulo Caixa Diário são imutáveis.
  const sessionClosed = await db.select({ id: cashSessions.id }).from(cashSessions).where(and(eq(cashSessions.businessDate, body.date), eq(cashSessions.financialAccountId, Number(body.financialAccountId)), eq(cashSessions.status, "fechado"))).limit(1);
  if (sessionClosed[0]) {
    return Response.json({ error: "Este dia já foi fechado pelo módulo Caixa Diário e não pode ser alterado. Ajustes devem ser feitos pelo administrador no Caixa Diário." }, { status: 409 });
  }
  if (existing[0]) {
    const [r] = await db.update(cashClosings).set({
      systemBalance: String(system),
      countedValue: String(counted),
      difference: String(diff),
      justification: body.justification || null,
      responsible: body.responsible || me.name,
    }).where(eq(cashClosings.id, existing[0].id)).returning();
    await audit(me.id, "update", "cash_closings", r.id, existing[0], r);
    return Response.json(r);
  }
  const [r] = await db.insert(cashClosings).values({
    date: body.date,
    financialAccountId: Number(body.financialAccountId),
    systemBalance: String(system),
    countedValue: String(counted),
    difference: String(diff),
    justification: body.justification || null,
    responsible: body.responsible || me.name,
    createdBy: me.id,
  }).returning();
  await audit(me.id, "create", "cash_closings", r.id, null, r);
  return Response.json(r);
}
