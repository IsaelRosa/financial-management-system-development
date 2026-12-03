import { db } from "@/db";
import {
  transactions,
  transactionSplits,
  chartAccounts,
  chartGroups,
  entities,
  financialAccounts,
  wallets,
  paymentMethods,
  contacts,
  systemSettings,
} from "@/db/schema";
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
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
  const type = url.searchParams.get("type");
  const entityId = url.searchParams.get("entityId");
  const accountId = url.searchParams.get("accountId");
  const walletId = url.searchParams.get("walletId");
  const methodId = url.searchParams.get("methodId");
  const chartId = url.searchParams.get("chartId");
  const status = url.searchParams.get("status") ?? "ativo";
  const q = url.searchParams.get("q");
  const limit = Math.min(Number(url.searchParams.get("limit") ?? 500), 2000);

  const conds: ReturnType<typeof eq>[] = [];
  if (status !== "all") conds.push(eq(transactions.status, status));
  if (from) conds.push(gte(transactions.date, from));
  if (to) conds.push(lte(transactions.date, to));
  if (type) conds.push(eq(transactions.type, type));
  if (entityId) conds.push(eq(transactions.entityId, Number(entityId)));
  if (accountId) conds.push(eq(transactions.financialAccountId, Number(accountId)));
  if (methodId) conds.push(eq(transactions.paymentMethodId, Number(methodId)));
  if (chartId) conds.push(eq(transactions.chartAccountId, Number(chartId)));

  let rows = await db
    .select()
    .from(transactions)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(transactions.date), desc(transactions.id))
    .limit(limit);

  if (walletId) {
    const splits = await db.select().from(transactionSplits);
    const txIds = new Set(splits.filter((s) => s.walletId === Number(walletId)).map((s) => s.transactionId));
    rows = rows.filter((t) => t.walletId === Number(walletId) || txIds.has(t.id));
  }
  if (q) {
    const needle = q.toLowerCase();
    rows = rows.filter(
      (t) =>
        (t.description ?? "").toLowerCase().includes(needle) ||
        (t.documentNumber ?? "").toLowerCase().includes(needle) ||
        (t.notes ?? "").toLowerCase().includes(needle)
    );
  }

  const [charts, groups, ents, accs, wals, methods, cts, splitsAll] = await Promise.all([
    db.select().from(chartAccounts),
    db.select().from(chartGroups),
    db.select().from(entities),
    db.select().from(financialAccounts),
    db.select().from(wallets),
    db.select().from(paymentMethods),
    db.select().from(contacts),
    db.select().from(transactionSplits),
  ]);
  const chartMap = new Map(charts.map((c) => [c.id, c]));
  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const entMap = new Map(ents.map((e) => [e.id, e]));
  const accMap = new Map(accs.map((a) => [a.id, a]));
  const walMap = new Map(wals.map((w) => [w.id, w]));
  const metMap = new Map(methods.map((m) => [m.id, m]));
  const ctsMap = new Map(cts.map((c) => [c.id, c]));
  const splitsByTx = new Map<number, typeof splitsAll>();
  for (const s of splitsAll) {
    const arr = splitsByTx.get(s.transactionId) ?? [];
    arr.push(s);
    splitsByTx.set(s.transactionId, arr);
  }

  // running balance (chronological)
  const chrono = [...rows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));
  let running = 0;
  const runMap = new Map<number, number>();
  // compute opening before `from` for context
  if (from) {
    const prev = await db.execute(sql`
      select coalesce(sum(case when type='entrada' then amount::numeric else -amount::numeric end),0)::float as s
      from transactions where status='ativo' and date < ${from}
      ${entityId ? sql`and entity_id = ${Number(entityId)}` : sql``}
      ${accountId ? sql`and financial_account_id = ${Number(accountId)}` : sql``}
    `);
    // @ts-expect-error rows
    const base: number = prev.rows?.[0]?.s ?? 0;
    // add initial balances of accounts in scope
    let init = 0;
    for (const a of accs) {
      if (accountId && a.id !== Number(accountId)) continue;
      init += n(a.initialBalance);
    }
    running = init + base;
  }
  for (const t of chrono) {
    running += t.type === "entrada" ? n(t.amount) : -n(t.amount);
    runMap.set(t.id, running);
  }

  const data = rows.map((t) => ({
    ...t,
    amountNum: n(t.amount),
    runningBalance: runMap.get(t.id) ?? 0,
    chartName: t.chartAccountId ? chartMap.get(t.chartAccountId)?.name ?? null : null,
    chartCode: t.chartAccountId ? chartMap.get(t.chartAccountId)?.code ?? null : null,
    groupName: t.groupId ? groupMap.get(t.groupId)?.name ?? null : (t.chartAccountId ? groupMap.get(chartMap.get(t.chartAccountId)?.groupId ?? -1)?.name ?? null : null),
    entityName: t.entityId ? entMap.get(t.entityId)?.shortName ?? entMap.get(t.entityId)?.name ?? null : null,
    accountName: accMap.get(t.financialAccountId ?? -1)?.name ?? null,
    accountType: accMap.get(t.financialAccountId ?? -1)?.type ?? null,
    walletName: t.walletId ? walMap.get(t.walletId)?.name ?? null : null,
    walletColor: t.walletId ? walMap.get(t.walletId)?.color ?? null : null,
    methodName: t.paymentMethodId ? metMap.get(t.paymentMethodId)?.name ?? null : null,
    contactName: t.contactId ? ctsMap.get(t.contactId)?.name ?? null : null,
    splits: (splitsByTx.get(t.id) ?? []).map((s) => ({
      ...s,
      amountNum: n(s.amount),
      walletName: walMap.get(s.walletId)?.name ?? null,
      walletColor: walMap.get(s.walletId)?.color ?? null,
    })),
  }));

  return Response.json({ transactions: data });
}

async function walletBalanceNow(walletId: number, excludeTxId?: number): Promise<number> {
  const w = await db.select().from(wallets).where(eq(wallets.id, walletId)).limit(1);
  if (!w[0]) return 0;
  let bal = n(w[0].initialBalance);
  const txs = await db.select().from(transactions).where(eq(transactions.status, "ativo"));
  const splits = await db.select().from(transactionSplits);
  const byTx = new Map<number, typeof splits>();
  for (const s of splits) {
    const a = byTx.get(s.transactionId) ?? [];
    a.push(s);
    byTx.set(s.transactionId, a);
  }
  for (const t of txs) {
    if (excludeTxId && t.id === excludeTxId) continue;
    if (t.type === "entrada") {
      const sp = byTx.get(t.id);
      if (sp && sp.length > 0) {
        for (const s of sp) {
          if (s.walletId === walletId) bal += n(s.amount);
        }
      } else if (t.walletId === walletId) {
        bal += n(t.amount);
      }
    } else {
      if (t.walletId === walletId) bal -= n(t.amount);
    }
  }
  return bal;
}

export async function POST(req: Request) {
  const me = await getSessionUser();
  if (!me || !canWrite(me.role)) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const body = await req.json().catch(() => ({}));

  const amount = Number(body.amount);
  if (!body.date || !body.type || !body.financialAccountId || !body.description || !Number.isFinite(amount) || amount <= 0) {
    return Response.json({ error: "Preencha data, tipo, conta, descrição e valor maior que zero." }, { status: 400 });
  }
  if (!["entrada", "saida"].includes(body.type)) return Response.json({ error: "Tipo inválido." }, { status: 400 });

  const splits: { walletId: number; amount: number }[] = Array.isArray(body.splits) ? body.splits : [];
  if (body.type === "entrada" && splits.length > 0) {
    const sum = splits.reduce((a, s) => a + Number(s.amount || 0), 0);
    if (Math.abs(sum - amount) > 0.009) {
      return Response.json({ error: `A soma das destinações (${sum.toFixed(2)}) deve ser igual ao valor da entrada (${amount.toFixed(2)}).` }, { status: 400 });
    }
  }

  // negative wallet check for saidas
  if (body.type === "saida" && body.walletId) {
    const sets = await db.select().from(systemSettings);
    const allowNeg = sets.find((s) => s.key === "allow_negative_wallet")?.value === "true";
    if (!allowNeg && !isAdmin(me.role)) {
      const bal = await walletBalanceNow(Number(body.walletId));
      if (bal - amount < -0.009) {
        return Response.json({ error: `Saldo insuficiente na carteira (disponível: R$ ${bal.toFixed(2)}).` }, { status: 400 });
      }
    }
  }

  // auto group from chart
  let groupId = body.groupId || null;
  if (body.chartAccountId && !groupId) {
    const c = await db.select().from(chartAccounts).where(eq(chartAccounts.id, Number(body.chartAccountId))).limit(1);
    if (c[0]?.groupId) groupId = c[0].groupId;
  }

  const [row] = await db.insert(transactions).values({
    date: body.date,
    type: body.type,
    entityId: body.entityId || null,
    groupId,
    chartAccountId: body.chartAccountId || null,
    description: body.description,
    amount: String(amount),
    paymentMethodId: body.paymentMethodId || null,
    financialAccountId: Number(body.financialAccountId),
    walletId: body.walletId || (splits.length ? null : body.walletId || null),
    contactId: body.contactId || null,
    documentNumber: body.documentNumber || null,
    attachmentUrl: body.attachmentUrl || null,
    notes: body.notes || null,
    status: "ativo",
    createdBy: me.id,
  }).returning();

  if (splits.length > 0) {
    for (const s of splits) {
      if (!s.walletId || !s.amount) continue;
      await db.insert(transactionSplits).values({ transactionId: row.id, walletId: Number(s.walletId), amount: String(s.amount) });
    }
  }

  await audit(me.id, "create", "transactions", row.id, null, row);
  return Response.json(row);
}

export async function PUT(req: Request) {
  const me = await getSessionUser();
  if (!me || !canWrite(me.role)) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const url = new URL(req.url);
  const id = Number(url.searchParams.get("id"));
  const action = url.searchParams.get("action");
  if (!id) return Response.json({ error: "ID inválido" }, { status: 400 });

  const old = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  if (!old[0]) return Response.json({ error: "Lançamento não encontrado." }, { status: 404 });
  if (old[0].origin === "caixa_diario") {
    return Response.json({ error: "Lançamento gerado pelo Caixa Diário não pode ser alterado aqui. Use um ajuste no módulo Caixa Diário." }, { status: 409 });
  }

  if (action === "cancel") {
    const [r] = await db.update(transactions).set({ status: "cancelado", updatedAt: new Date() }).where(eq(transactions.id, id)).returning();
    await audit(me.id, "cancel", "transactions", id, old[0], r);
    return Response.json(r);
  }
  if (action === "restore") {
    const [r] = await db.update(transactions).set({ status: "ativo", updatedAt: new Date() }).where(eq(transactions.id, id)).returning();
    await audit(me.id, "restore", "transactions", id, old[0], r);
    return Response.json(r);
  }

  const body = await req.json().catch(() => ({}));
  const amount = Number(body.amount ?? old[0].amount);
  if (!Number.isFinite(amount) || amount <= 0) return Response.json({ error: "Valor inválido." }, { status: 400 });

  const splits: { walletId: number; amount: number }[] = Array.isArray(body.splits) ? body.splits : [];
  const type = body.type || old[0].type;
  if (type === "entrada" && splits.length > 0) {
    const sum = splits.reduce((a, s) => a + Number(s.amount || 0), 0);
    if (Math.abs(sum - amount) > 0.009) {
      return Response.json({ error: `A soma das destinações (${sum.toFixed(2)}) deve ser igual ao valor da entrada (${amount.toFixed(2)}).` }, { status: 400 });
    }
  }

  let groupId = body.groupId ?? old[0].groupId;
  const chartId = body.chartAccountId ?? old[0].chartAccountId;
  if (chartId && body.chartAccountId) {
    const c = await db.select().from(chartAccounts).where(eq(chartAccounts.id, Number(chartId))).limit(1);
    if (c[0]?.groupId) groupId = c[0].groupId;
  }

  const [r] = await db.update(transactions).set({
    date: body.date ?? old[0].date,
    type,
    entityId: body.entityId !== undefined ? body.entityId || null : old[0].entityId,
    groupId,
    chartAccountId: chartId || null,
    description: body.description ?? old[0].description,
    amount: String(amount),
    paymentMethodId: body.paymentMethodId !== undefined ? body.paymentMethodId || null : old[0].paymentMethodId,
    financialAccountId: body.financialAccountId ?? old[0].financialAccountId,
    walletId: splits.length > 0 ? null : (body.walletId !== undefined ? body.walletId || null : old[0].walletId),
    contactId: body.contactId !== undefined ? body.contactId || null : old[0].contactId,
    documentNumber: body.documentNumber ?? old[0].documentNumber,
    attachmentUrl: body.attachmentUrl ?? old[0].attachmentUrl,
    notes: body.notes ?? old[0].notes,
    updatedAt: new Date(),
  }).where(eq(transactions.id, id)).returning();

  await db.delete(transactionSplits).where(eq(transactionSplits.transactionId, id));
  if (splits.length > 0) {
    for (const s of splits) {
      if (!s.walletId || !s.amount) continue;
      await db.insert(transactionSplits).values({ transactionId: id, walletId: Number(s.walletId), amount: String(s.amount) });
    }
  }

  await audit(me.id, "update", "transactions", id, old[0], r);
  return Response.json(r);
}

export async function DELETE(req: Request) {
  const me = await getSessionUser();
  if (!me || !isAdmin(me.role)) return Response.json({ error: "Apenas administradores podem excluir lançamentos. Use cancelar." }, { status: 403 });
  const url = new URL(req.url);
  const id = Number(url.searchParams.get("id"));
  if (!id) return Response.json({ error: "ID inválido" }, { status: 400 });
  const old = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  if (old[0]?.origin === "caixa_diario") {
    return Response.json({ error: "Lançamento gerado pelo Caixa Diário não pode ser excluído. Use um ajuste no módulo Caixa Diário." }, { status: 409 });
  }
  await db.delete(transactionSplits).where(eq(transactionSplits.transactionId, id));
  await db.delete(transactions).where(eq(transactions.id, id));
  await audit(me.id, "delete", "transactions", id, old[0], null);
  return Response.json({ ok: true });
}
