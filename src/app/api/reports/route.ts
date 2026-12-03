import { db } from "@/db";
import {
  transactions,
  transactionSplits,
  transfers,
  financialAccounts,
  wallets,
  chartAccounts,
  chartGroups,
  entities,
  paymentMethods,
  contacts,
  payables,
  receivables,
} from "@/db/schema";
import { eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { n } from "@/lib/finance";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const me = await getSessionUser();
  if (!me) return Response.json({ error: "Não autenticado" }, { status: 401 });
  if (!can(me, "finance.read")) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const url = new URL(req.url);
  const year = Number(url.searchParams.get("year") ?? new Date().getFullYear());
  const from = url.searchParams.get("from") ?? `${year}-01-01`;
  const to = url.searchParams.get("to") ?? `${year}-12-31`;
  const entityId = url.searchParams.get("entityId") ? Number(url.searchParams.get("entityId")) : null;
  const accountId = url.searchParams.get("accountId") ? Number(url.searchParams.get("accountId")) : null;
  const walletId = url.searchParams.get("walletId") ? Number(url.searchParams.get("walletId")) : null;
  const chartId = url.searchParams.get("chartId") ? Number(url.searchParams.get("chartId")) : null;
  const methodId = url.searchParams.get("methodId") ? Number(url.searchParams.get("methodId")) : null;
  const origin = url.searchParams.get("origin"); // manual | caixa_diario | importacao_extrato

  const [txs, splits, trs, accs, wals, charts, groups, ents, methods, cts, pays, recs] = await Promise.all([
    db.select().from(transactions).where(eq(transactions.status, "ativo")),
    db.select().from(transactionSplits),
    db.select().from(transfers),
    db.select().from(financialAccounts),
    db.select().from(wallets),
    db.select().from(chartAccounts),
    db.select().from(chartGroups),
    db.select().from(entities),
    db.select().from(paymentMethods),
    db.select().from(contacts),
    db.select().from(payables),
    db.select().from(receivables),
  ]);

  const chMap = new Map(charts.map((c) => [c.id, c]));
  const gMap = new Map(groups.map((g) => [g.id, g]));
  const aMap = new Map(accs.map((a) => [a.id, a]));
  const wMap = new Map(wals.map((w) => [w.id, w]));
  const eMap = new Map(ents.map((e) => [e.id, e]));
  const mMap = new Map(methods.map((m) => [m.id, m]));
  const cMap = new Map(cts.map((c) => [c.id, c]));
  const byTx = new Map<number, { walletId: number; amount: number }[]>();
  for (const s of splits) {
    const arr = byTx.get(s.transactionId) ?? [];
    arr.push({ walletId: s.walletId, amount: n(s.amount) });
    byTx.set(s.transactionId, arr);
  }

  const matchBase = (t: { date: string; entityId: number | null }) => {
    if (t.date < from || t.date > to) return false;
    if (entityId && t.entityId && t.entityId !== entityId) return false;
    return true;
  };

  let filtered = txs.filter((t) => {
    if (!matchBase(t)) return false;
    if (accountId && t.financialAccountId !== accountId) return false;
    if (chartId && t.chartAccountId !== chartId) return false;
    if (methodId && t.paymentMethodId !== methodId) return false;
    if (origin && t.origin !== origin) return false;
    return true;
  });
  if (walletId) {
    filtered = filtered.filter((t) => {
      const sp = byTx.get(t.id);
      if (sp?.length) return sp.some((s) => s.walletId === walletId);
      return t.walletId === walletId;
    });
  }

  const enriched = filtered.map((t) => ({
    ...t,
    amountNum: n(t.amount),
    chartName: t.chartAccountId ? chMap.get(t.chartAccountId)?.name ?? "—" : "—",
    groupName: t.chartAccountId && chMap.get(t.chartAccountId)?.groupId ? gMap.get(chMap.get(t.chartAccountId)!.groupId!)?.name ?? "—" : t.groupId ? gMap.get(t.groupId)?.name ?? "—" : "—",
    accountName: aMap.get(t.financialAccountId)?.name ?? "—",
    walletName: (() => {
      const sp = byTx.get(t.id);
      if (sp?.length) return sp.map((s) => `${wMap.get(s.walletId)?.name ?? "?"} (R$ ${s.amount.toFixed(2)})`).join("; ");
      return t.walletId ? wMap.get(t.walletId)?.name ?? "—" : "Recursos Livres";
    })(),
    entityName: t.entityId ? eMap.get(t.entityId)?.shortName ?? "—" : "—",
    methodName: t.paymentMethodId ? mMap.get(t.paymentMethodId)?.name ?? "—" : "—",
    contactName: t.contactId ? cMap.get(t.contactId)?.name ?? "—" : "—",
  })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));

  // opening balance before `from`
  let abertura = accs.filter((a) => !accountId || a.id === accountId).reduce((a, b) => a + n(b.initialBalance), 0);
  for (const t of txs) {
    if (t.date >= from) continue;
    if (entityId && t.entityId && t.entityId !== entityId) continue;
    if (accountId && t.financialAccountId !== accountId) continue;
    abertura += t.type === "entrada" ? n(t.amount) : -n(t.amount);
  }
  if (!walletId && !chartId && !methodId) {
    for (const tr of trs) {
      if (tr.date >= from) continue;
      if (entityId && tr.entityId && tr.entityId !== entityId) continue;
      if (accountId) {
        if (tr.toAccountId === accountId) abertura += n(tr.amount);
        if (tr.fromAccountId === accountId) abertura -= n(tr.amount);
      }
    }
  }

  const receitas = enriched.filter((t) => t.type === "entrada");
  const despesas = enriched.filter((t) => t.type === "saida");
  const totRec = receitas.reduce((a, t) => a + t.amountNum, 0);
  const totDes = despesas.reduce((a, t) => a + t.amountNum, 0);

  // by category
  const byCat = new Map<string, { receitas: number; despesas: number }>();
  for (const t of enriched) {
    const key = `${t.groupName} › ${t.chartName}`;
    const cur = byCat.get(key) ?? { receitas: 0, despesas: 0 };
    if (t.type === "entrada") cur.receitas += t.amountNum;
    else cur.despesas += t.amountNum;
    byCat.set(key, cur);
  }

  // by wallet (gerencial)
  const byWallet = new Map<string, { receitas: number; despesas: number }>();
  for (const t of txs) {
    if (!matchBase(t)) continue;
    if (accountId && t.financialAccountId !== accountId) continue;
    if (chartId && t.chartAccountId !== chartId) continue;
    if (methodId && t.paymentMethodId !== methodId) continue;
    const sp = byTx.get(t.id);
    if (t.type === "entrada") {
      if (sp?.length) {
        for (const s of sp) {
          if (walletId && s.walletId !== walletId) continue;
          const key = wMap.get(s.walletId)?.name ?? "?";
          const cur = byWallet.get(key) ?? { receitas: 0, despesas: 0 };
          cur.receitas += s.amount;
          byWallet.set(key, cur);
        }
      } else {
        const wid = t.walletId;
        if (walletId && wid !== walletId && wid !== null) continue;
        const key = wid ? wMap.get(wid)?.name ?? "?" : "Recursos Livres";
        const cur = byWallet.get(key) ?? { receitas: 0, despesas: 0 };
        cur.receitas += n(t.amount);
        byWallet.set(key, cur);
      }
    } else {
      const wid = t.walletId;
      if (walletId && wid !== walletId && wid !== null) continue;
      const key = wid ? wMap.get(wid)?.name ?? "?" : "Recursos Livres";
      const cur = byWallet.get(key) ?? { receitas: 0, despesas: 0 };
      cur.despesas += n(t.amount);
      byWallet.set(key, cur);
    }
  }

  // by account (físico/bancário)
  const byAccount = new Map<string, { receitas: number; despesas: number; tipo: string }>();
  for (const t of enriched) {
    const acc = aMap.get(t.financialAccountId);
    const key = acc?.name ?? "?";
    const cur = byAccount.get(key) ?? { receitas: 0, despesas: 0, tipo: acc?.type ?? "" };
    if (t.type === "entrada") cur.receitas += t.amountNum;
    else cur.despesas += t.amountNum;
    byAccount.set(key, cur);
  }

  // annual control — 12 months
  const dOf = (s: string) => new Date(s + "T12:00:00");
  let openYear = accs.reduce((a, b) => a + n(b.initialBalance), 0);
  for (const t of txs) {
    if (dOf(t.date).getFullYear() < year) openYear += t.type === "entrada" ? n(t.amount) : -n(t.amount);
    if (entityId && t.entityId && t.entityId !== entityId) openYear -= t.type === "entrada" ? n(t.amount) : -n(t.amount); // correction
  }
  // recompute correctly with entity filter
  openYear = accs.reduce((a, b) => a + n(b.initialBalance), 0);
  for (const t of txs) {
    if (entityId && t.entityId && t.entityId !== entityId) continue;
    if (dOf(t.date).getFullYear() < year) openYear += t.type === "entrada" ? n(t.amount) : -n(t.amount);
  }
  const annual: { mes: number; abertura: number; receitas: number; despesas: number; resultado: number; acumulado: number; caixa: number; banco: number }[] = [];
  let run = openYear;
  const caixaIds = new Set(accs.filter((a) => a.type === "caixa").map((a) => a.id));
  for (let m = 1; m <= 12; m++) {
    const mt = txs.filter((t) => {
      const d = dOf(t.date);
      if (d.getFullYear() !== year || d.getMonth() + 1 !== m) return false;
      if (entityId && t.entityId && t.entityId !== entityId) return false;
      return true;
    });
    const r = mt.filter((t) => t.type === "entrada").reduce((a, t) => a + n(t.amount), 0);
    const d2 = mt.filter((t) => t.type === "saida").reduce((a, t) => a + n(t.amount), 0);
    const aberturaM = run;
    run += r - d2;
    // caixa/banco accumulated until this month
    let caixa = accs.filter((a) => a.type === "caixa").reduce((a, b) => a + n(b.initialBalance), 0);
    let banco = accs.filter((a) => a.type !== "caixa").reduce((a, b) => a + n(b.initialBalance), 0);
    for (const t of txs) {
      const d = dOf(t.date);
      if (d.getFullYear() > year || (d.getFullYear() === year && d.getMonth() + 1 > m)) continue;
      if (entityId && t.entityId && t.entityId !== entityId) continue;
      const v = t.type === "entrada" ? n(t.amount) : -n(t.amount);
      if (caixaIds.has(t.financialAccountId)) caixa += v; else banco += v;
    }
    for (const tr of trs) {
      const d = dOf(tr.date);
      if (d.getFullYear() > year || (d.getFullYear() === year && d.getMonth() + 1 > m)) continue;
      if (entityId && tr.entityId && tr.entityId !== entityId) continue;
      const v = n(tr.amount);
      const fC = caixaIds.has(tr.fromAccountId);
      const tC = caixaIds.has(tr.toAccountId);
      if (fC && !tC) { caixa -= v; banco += v; }
      else if (!fC && tC) { caixa += v; banco -= v; }
    }
    annual.push({ mes: m, abertura: aberturaM, receitas: r, despesas: d2, resultado: r - d2, acumulado: run, caixa, banco });
  }

  const trFiltered = trs.filter((t) => t.date >= from && t.date <= to && (!entityId || !t.entityId || t.entityId === entityId)).map((t) => ({
    ...t,
    amountNum: n(t.amount),
    fromName: aMap.get(t.fromAccountId)?.name ?? "—",
    toName: aMap.get(t.toAccountId)?.name ?? "—",
  }));

  return Response.json({
    abertura,
    fechamento: abertura + totRec - totDes,
    totRec,
    totDes,
    resultado: totRec - totDes,
    count: enriched.length,
    movements: enriched,
    byCategory: [...byCat.entries()].map(([name, v]) => ({ name, ...v, resultado: v.receitas - v.despesas })),
    byWallet: [...byWallet.entries()].map(([name, v]) => ({ name, ...v, resultado: v.receitas - v.despesas })),
    byAccount: [...byAccount.entries()].map(([name, v]) => ({ name, ...v, resultado: v.receitas - v.despesas })),
    annual,
    transfers: trFiltered,
  });
}
