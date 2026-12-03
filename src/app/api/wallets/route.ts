import { db } from "@/db";
import { wallets, transactions, transactionSplits, chartAccounts, financialAccounts, entities } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { n } from "@/lib/finance";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const me = await getSessionUser();
  if (!me) return Response.json({ error: "Não autenticado" }, { status: 401 });
  if (!can(me, "finance.read")) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const url = new URL(req.url);
  const statementId = url.searchParams.get("statement");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");

  const ws = await db.select().from(wallets);
  const txs = await db.select().from(transactions).where(eq(transactions.status, "ativo"));
  const splits = await db.select().from(transactionSplits);
  const [charts, accs, ents] = await Promise.all([
    db.select().from(chartAccounts),
    db.select().from(financialAccounts),
    db.select().from(entities),
  ]);
  const chMap = new Map(charts.map((c) => [c.id, c]));
  const aMap = new Map(accs.map((a) => [a.id, a]));
  const eMap = new Map(ents.map((e) => [e.id, e]));

  const byTx = new Map<number, { walletId: number; amount: number }[]>();
  for (const s of splits) {
    const arr = byTx.get(s.transactionId) ?? [];
    arr.push({ walletId: s.walletId, amount: n(s.amount) });
    byTx.set(s.transactionId, arr);
  }

  const balances = ws.map((w) => {
    let recebido = 0;
    let utilizado = 0;
    for (const t of txs) {
      const sp = byTx.get(t.id);
      if (t.type === "entrada") {
        if (sp && sp.length > 0) {
          for (const s of sp) {
            if (s.walletId === w.id) recebido += s.amount;
          }
        } else if (t.walletId === w.id) {
          recebido += n(t.amount);
        } else if (!t.walletId && w.name === "Recursos Livres") {
          recebido += n(t.amount);
        }
      } else {
        if (t.walletId === w.id) utilizado += n(t.amount);
        else if (!t.walletId && w.name === "Recursos Livres") utilizado += n(t.amount);
      }
    }
    const inicial = n(w.initialBalance);
    return {
      ...w,
      inicial,
      recebido,
      utilizado,
      transferido: 0,
      saldo: inicial + recebido - utilizado,
    };
  });

  if (!statementId) return Response.json({ wallets: balances });

  const wid = Number(statementId);
  const w = ws.find((x) => x.id === wid);
  if (!w) return Response.json({ error: "Carteira não encontrada" }, { status: 404 });

  type Row = { date: string; id: number; description: string; type: string; value: number; accountName: string | null; chartName: string | null; entityName: string | null };
  const rows: Row[] = [];
  let opening = n(w.initialBalance);
  for (const t of txs) {
    const sp = byTx.get(t.id);
    let val: number | null = null;
    let dir: "entrada" | "saida" | null = null;
    if (t.type === "entrada") {
      if (sp?.length) {
        const mine = sp.filter((s) => s.walletId === wid).reduce((a, s) => a + s.amount, 0);
        if (mine > 0) { val = mine; dir = "entrada"; }
      } else if (t.walletId === wid || (!t.walletId && w.name === "Recursos Livres")) {
        val = n(t.amount); dir = "entrada";
      }
    } else {
      if (t.walletId === wid || (!t.walletId && w.name === "Recursos Livres")) {
        val = n(t.amount); dir = "saida";
      }
    }
    if (val === null || !dir) continue;
    const before = from && t.date < from;
    if (before) {
      opening += dir === "entrada" ? val : -val;
      continue;
    }
    if (from && t.date < from) continue;
    if (to && t.date > to) continue;
    rows.push({
      date: t.date,
      id: t.id,
      description: t.description,
      type: dir,
      value: val,
      accountName: aMap.get(t.financialAccountId)?.name ?? null,
      chartName: t.chartAccountId ? chMap.get(t.chartAccountId)?.name ?? null : null,
      entityName: t.entityId ? eMap.get(t.entityId)?.shortName ?? null : null,
    });
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));
  let run = opening;
  const withRun = rows.map((r) => {
    run += r.type === "entrada" ? r.value : -r.value;
    return { ...r, saldo: run };
  });
  const totIn = rows.filter((r) => r.type === "entrada").reduce((a, r) => a + r.value, 0);
  const totOut = rows.filter((r) => r.type === "saida").reduce((a, r) => a + r.value, 0);

  return Response.json({
    wallet: balances.find((b) => b.id === wid),
    opening,
    totalIn: totIn,
    totalOut: totOut,
    closing: opening + totIn - totOut,
    movements: withRun.reverse(),
  });
}
