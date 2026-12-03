import { db } from "@/db";
import { payables, receivables, transactions, transactionSplits, contacts, chartAccounts, wallets, financialAccounts, systemSettings } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { getSessionUser, canWrite, isAdmin, audit } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { n } from "@/lib/finance";

async function walletBalance(walletId: number): Promise<number> {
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
    if (t.type === "entrada") {
      const sp = byTx.get(t.id);
      if (sp && sp.length > 0) {
        for (const s of sp) if (s.walletId === walletId) bal += n(s.amount);
      } else if (t.walletId === walletId) bal += n(t.amount);
    } else if (t.walletId === walletId) bal -= n(t.amount);
  }
  return bal;
}

export const dynamic = "force-dynamic";

function statusOf(due: string, total: number, paid: number, kind: "pagar" | "receber", current: string): string {
  if (current === "cancelado") return "cancelado";
  if (paid >= total - 0.009 && total > 0) return kind === "pagar" ? "pago" : "recebido";
  const today = new Date().toISOString().slice(0, 10);
  if (due < today) return "atrasado";
  if (paid > 0.009) return "parcial";
  return "pendente";
}

export async function GET(req: Request) {
  const me = await getSessionUser();
  if (!me) return Response.json({ error: "Não autenticado" }, { status: 401 });
  if (!can(me, "finance.read")) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const url = new URL(req.url);
  const kind = (url.searchParams.get("kind") ?? "pagar") as "pagar" | "receber";
  const status = url.searchParams.get("status");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");

  const [cts, charts, wals, accs] = await Promise.all([
    db.select().from(contacts),
    db.select().from(chartAccounts),
    db.select().from(wallets),
    db.select().from(financialAccounts),
  ]);
  const cMap = new Map(cts.map((c) => [c.id, c]));
  const chMap = new Map(charts.map((c) => [c.id, c]));
  const wMap = new Map(wals.map((w) => [w.id, w]));
  const aMap = new Map(accs.map((a) => [a.id, a]));

  if (kind === "pagar") {
    let rows = await db.select().from(payables).orderBy(desc(payables.dueDate)).limit(2000);
    if (status) rows = rows.filter((r) => r.status === status);
    if (from) rows = rows.filter((r) => r.dueDate >= from);
    if (to) rows = rows.filter((r) => r.dueDate <= to);
    return Response.json({
      items: rows.map((r) => ({
        ...r,
        amountNum: n(r.amount),
        paidNum: n(r.paidAmount),
        openNum: n(r.amount) - n(r.paidAmount),
        contactName: r.contactId ? cMap.get(r.contactId)?.name ?? null : null,
        chartName: r.chartAccountId ? chMap.get(r.chartAccountId)?.name ?? null : null,
        walletName: r.walletId ? wMap.get(r.walletId)?.name ?? null : null,
        accountName: r.financialAccountId ? aMap.get(r.financialAccountId)?.name ?? null : null,
      })),
    });
  } else {
    let rows = await db.select().from(receivables).orderBy(desc(receivables.dueDate)).limit(2000);
    if (status) rows = rows.filter((r) => r.status === status);
    if (from) rows = rows.filter((r) => r.dueDate >= from);
    if (to) rows = rows.filter((r) => r.dueDate <= to);
    return Response.json({
      items: rows.map((r) => ({
        ...r,
        amountNum: n(r.amount),
        paidNum: n(r.receivedAmount),
        openNum: n(r.amount) - n(r.receivedAmount),
        contactName: r.contactId ? cMap.get(r.contactId)?.name ?? null : null,
        chartName: r.chartAccountId ? chMap.get(r.chartAccountId)?.name ?? null : null,
        walletName: r.walletId ? wMap.get(r.walletId)?.name ?? null : null,
        accountName: r.financialAccountId ? aMap.get(r.financialAccountId)?.name ?? null : null,
      })),
    });
  }
}

export async function POST(req: Request) {
  const me = await getSessionUser();
  if (!me || !canWrite(me.role)) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const url = new URL(req.url);
  const kind = (url.searchParams.get("kind") ?? "pagar") as "pagar" | "receber";
  const body = await req.json().catch(() => ({}));
  const total = Number(body.amount);
  if (!body.description || !body.dueDate || !Number.isFinite(total) || total <= 0)
    return Response.json({ error: "Preencha descrição, vencimento e valor." }, { status: 400 });

  const parcels = Math.max(1, Math.min(60, Number(body.installments ?? 1)));
  const baseDate = new Date(body.dueDate + "T12:00:00");
  const per = Math.round((total / parcels) * 100) / 100;

  if (kind === "pagar") {
    const created: typeof payables.$inferSelect[] = [];
    for (let i = 0; i < parcels; i++) {
      const d = new Date(baseDate);
      d.setMonth(d.getMonth() + i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const val = i === parcels - 1 ? Math.round((total - per * (parcels - 1)) * 100) / 100 : per;
      const [r] = await db.insert(payables).values({
        contactId: body.contactId || null,
        entityId: body.entityId || null,
        description: parcels > 1 ? `${body.description} (${i + 1}/${parcels})` : body.description,
        chartAccountId: body.chartAccountId || null,
        walletId: body.walletId || null,
        financialAccountId: body.financialAccountId || null,
        amount: String(val),
        paidAmount: "0",
        dueDate: iso,
        status: statusOf(iso, val, 0, kind, "pendente"),
        installmentsTotal: parcels,
        installmentNumber: i + 1,
        notes: body.notes || null,
      }).returning();
      created.push(r);
    }
    if (created[0]) {
      for (const c of created.slice(1)) {
        await db.update(payables).set({ parentId: created[0].id }).where(eq(payables.id, c.id));
      }
    }
    await audit(me.id, "create", "payables", created[0]?.id, null, { count: parcels, total });
    return Response.json({ items: created });
  } else {
    const created: typeof receivables.$inferSelect[] = [];
    for (let i = 0; i < parcels; i++) {
      const d = new Date(baseDate);
      d.setMonth(d.getMonth() + i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const val = i === parcels - 1 ? Math.round((total - per * (parcels - 1)) * 100) / 100 : per;
      const [r] = await db.insert(receivables).values({
        contactId: body.contactId || null,
        entityId: body.entityId || null,
        description: parcels > 1 ? `${body.description} (${i + 1}/${parcels})` : body.description,
        chartAccountId: body.chartAccountId || null,
        walletId: body.walletId || null,
        financialAccountId: body.financialAccountId || null,
        paymentMethodId: body.paymentMethodId || null,
        amount: String(val),
        receivedAmount: "0",
        dueDate: iso,
        status: statusOf(iso, val, 0, kind, "pendente"),
        installmentsTotal: parcels,
        installmentNumber: i + 1,
        notes: body.notes || null,
      }).returning();
      created.push(r);
    }
    if (created[0]) {
      for (const c of created.slice(1)) {
        await db.update(receivables).set({ parentId: created[0].id }).where(eq(receivables.id, c.id));
      }
    }
    await audit(me.id, "create", "receivables", created[0]?.id, null, { count: parcels, total });
    return Response.json({ items: created });
  }
}

export async function PUT(req: Request) {
  const me = await getSessionUser();
  if (!me || !canWrite(me.role)) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const url = new URL(req.url);
  const kind = (url.searchParams.get("kind") ?? "pagar") as "pagar" | "receber";
  const id = Number(url.searchParams.get("id"));
  const action = url.searchParams.get("action") ?? "update";
  if (!id) return Response.json({ error: "ID inválido" }, { status: 400 });
  const body = await req.json().catch(() => ({}));

  if (kind === "pagar") {
    const old = await db.select().from(payables).where(eq(payables.id, id)).limit(1);
    if (!old[0]) return Response.json({ error: "Título não encontrado" }, { status: 404 });

    if (action === "settle") {
      const payValue = Number(body.value ?? n(old[0].amount) - n(old[0].paidAmount));
      const payDate: string = body.date ?? new Date().toISOString().slice(0, 10);
      const accId = body.financialAccountId ?? old[0].financialAccountId;
      if (!accId) return Response.json({ error: "Informe a conta utilizada no pagamento." }, { status: 400 });
      if (!Number.isFinite(payValue) || payValue <= 0) return Response.json({ error: "Valor inválido." }, { status: 400 });
      if (old[0].walletId && !isAdmin(me.role)) {
        const sets = await db.select().from(systemSettings);
        const allowNeg = sets.find((s) => s.key === "allow_negative_wallet")?.value === "true";
        if (!allowNeg) {
          const wbal = await walletBalance(old[0].walletId);
          if (wbal - payValue < -0.009) {
            return Response.json({ error: `Saldo insuficiente na carteira (disponível: R$ ${wbal.toFixed(2)}).` }, { status: 400 });
          }
        }
      }
      const newPaid = n(old[0].paidAmount) + payValue;
      // create transaction (saida)
      const [tx] = await db.insert(transactions).values({
        date: payDate,
        type: "saida",
        entityId: old[0].entityId,
        chartAccountId: old[0].chartAccountId,
        description: `Pagamento: ${old[0].description}`,
        amount: String(payValue),
        paymentMethodId: body.paymentMethodId || null,
        financialAccountId: Number(accId),
        walletId: old[0].walletId,
        contactId: old[0].contactId,
        documentNumber: body.documentNumber || null,
        notes: `Baixa da conta a pagar #${id}`,
        status: "ativo",
        createdBy: me.id,
      }).returning();
      const st = statusOf(old[0].dueDate, n(old[0].amount), newPaid, kind, newPaid >= n(old[0].amount) - 0.009 ? "pago" : "pendente");
      const [r] = await db.update(payables).set({
        paidAmount: String(newPaid),
        paymentDate: newPaid >= n(old[0].amount) - 0.009 ? payDate : old[0].paymentDate,
        financialAccountId: Number(accId),
        status: st === "pendente" && newPaid > 0 ? "parcial" : st,
      }).where(eq(payables.id, id)).returning();
      await audit(me.id, "settle", "payables", id, old[0], { ...r, txId: tx.id });
      return Response.json(r);
    }
    if (action === "cancel") {
      const [r] = await db.update(payables).set({ status: "cancelado" }).where(eq(payables.id, id)).returning();
      await audit(me.id, "cancel", "payables", id, old[0], r);
      return Response.json(r);
    }
    const [r] = await db.update(payables).set({
      contactId: body.contactId !== undefined ? body.contactId || null : old[0].contactId,
      entityId: body.entityId !== undefined ? body.entityId || null : old[0].entityId,
      description: body.description ?? old[0].description,
      chartAccountId: body.chartAccountId !== undefined ? body.chartAccountId || null : old[0].chartAccountId,
      walletId: body.walletId !== undefined ? body.walletId || null : old[0].walletId,
      financialAccountId: body.financialAccountId !== undefined ? body.financialAccountId || null : old[0].financialAccountId,
      amount: body.amount ? String(body.amount) : old[0].amount,
      dueDate: body.dueDate ?? old[0].dueDate,
      notes: body.notes ?? old[0].notes,
      status: statusOf(body.dueDate ?? old[0].dueDate, Number(body.amount ?? old[0].amount), n(old[0].paidAmount), kind, old[0].status),
    }).where(eq(payables.id, id)).returning();
    await audit(me.id, "update", "payables", id, old[0], r);
    return Response.json(r);
  } else {
    const old = await db.select().from(receivables).where(eq(receivables.id, id)).limit(1);
    if (!old[0]) return Response.json({ error: "Título não encontrado" }, { status: 404 });
    if (action === "settle") {
      const recValue = Number(body.value ?? n(old[0].amount) - n(old[0].receivedAmount));
      const recDate: string = body.date ?? new Date().toISOString().slice(0, 10);
      const accId = body.financialAccountId ?? old[0].financialAccountId;
      if (!accId) return Response.json({ error: "Informe a conta do recebimento." }, { status: 400 });
      if (!Number.isFinite(recValue) || recValue <= 0) return Response.json({ error: "Valor inválido." }, { status: 400 });
      const newRec = n(old[0].receivedAmount) + recValue;
      const [tx] = await db.insert(transactions).values({
        date: recDate,
        type: "entrada",
        entityId: old[0].entityId,
        chartAccountId: old[0].chartAccountId,
        description: `Recebimento: ${old[0].description}`,
        amount: String(recValue),
        paymentMethodId: body.paymentMethodId ?? old[0].paymentMethodId,
        financialAccountId: Number(accId),
        walletId: old[0].walletId,
        contactId: old[0].contactId,
        documentNumber: body.documentNumber || null,
        notes: `Baixa da conta a receber #${id}`,
        status: "ativo",
        createdBy: me.id,
      }).returning();
      const done = newRec >= n(old[0].amount) - 0.009;
      const [r] = await db.update(receivables).set({
        receivedAmount: String(newRec),
        receiptDate: done ? recDate : old[0].receiptDate,
        financialAccountId: Number(accId),
        status: done ? "recebido" : newRec > 0 ? "parcial" : old[0].status,
      }).where(eq(receivables.id, id)).returning();
      await audit(me.id, "settle", "receivables", id, old[0], { ...r, txId: tx.id });
      return Response.json(r);
    }
    if (action === "cancel") {
      const [r] = await db.update(receivables).set({ status: "cancelado" }).where(eq(receivables.id, id)).returning();
      await audit(me.id, "cancel", "receivables", id, old[0], r);
      return Response.json(r);
    }
    const [r] = await db.update(receivables).set({
      contactId: body.contactId !== undefined ? body.contactId || null : old[0].contactId,
      entityId: body.entityId !== undefined ? body.entityId || null : old[0].entityId,
      description: body.description ?? old[0].description,
      chartAccountId: body.chartAccountId !== undefined ? body.chartAccountId || null : old[0].chartAccountId,
      walletId: body.walletId !== undefined ? body.walletId || null : old[0].walletId,
      financialAccountId: body.financialAccountId !== undefined ? body.financialAccountId || null : old[0].financialAccountId,
      paymentMethodId: body.paymentMethodId !== undefined ? body.paymentMethodId || null : old[0].paymentMethodId,
      amount: body.amount ? String(body.amount) : old[0].amount,
      dueDate: body.dueDate ?? old[0].dueDate,
      notes: body.notes ?? old[0].notes,
      status: statusOf(body.dueDate ?? old[0].dueDate, Number(body.amount ?? old[0].amount), n(old[0].receivedAmount), kind, old[0].status),
    }).where(eq(receivables.id, id)).returning();
    await audit(me.id, "update", "receivables", id, old[0], r);
    return Response.json(r);
  }
}

export async function DELETE(req: Request) {
  const me = await getSessionUser();
  if (!me || !isAdmin(me.role)) return Response.json({ error: "Apenas administradores." }, { status: 403 });
  const url = new URL(req.url);
  const kind = (url.searchParams.get("kind") ?? "pagar") as "pagar" | "receber";
  const id = Number(url.searchParams.get("id"));
  if (!id) return Response.json({ error: "ID inválido" }, { status: 400 });
  if (kind === "pagar") {
    const old = await db.select().from(payables).where(eq(payables.id, id)).limit(1);
    await db.delete(payables).where(eq(payables.id, id));
    await audit(me.id, "delete", "payables", id, old[0], null);
  } else {
    const old = await db.select().from(receivables).where(eq(receivables.id, id)).limit(1);
    await db.delete(receivables).where(eq(receivables.id, id));
    await audit(me.id, "delete", "receivables", id, old[0], null);
  }
  return Response.json({ ok: true });
}
