import { db } from "@/db";
import {
  transactions,
  transactionSplits,
  transfers,
  financialAccounts,
  wallets,
  payables,
  receivables,
  budgets,
  chartAccounts,
  chartGroups,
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
  const month = url.searchParams.get("month") ? Number(url.searchParams.get("month")) : null;
  const entityId = url.searchParams.get("entityId") ? Number(url.searchParams.get("entityId")) : null;
  const accountId = url.searchParams.get("accountId") ? Number(url.searchParams.get("accountId")) : null;
  const methodId = url.searchParams.get("methodId") ? Number(url.searchParams.get("methodId")) : null;

  const [txs, trs, accs, wals, splits, pays, recs, buds, charts, groups] = await Promise.all([
    db.select().from(transactions).where(eq(transactions.status, "ativo")),
    db.select().from(transfers),
    db.select().from(financialAccounts),
    db.select().from(wallets),
    db.select().from(transactionSplits),
    db.select().from(payables),
    db.select().from(receivables),
    db.select().from(budgets),
    db.select().from(chartAccounts),
    db.select().from(chartGroups),
  ]);

  const inScope = (t: { entityId: number | null; financialAccountId?: number | null; paymentMethodId?: number | null }) => {
    if (entityId && t.entityId && t.entityId !== entityId) return false;
    if (accountId && "financialAccountId" in t && t.financialAccountId !== accountId) return false;
    if (methodId && "paymentMethodId" in t && t.paymentMethodId !== methodId) return false;
    return true;
  };

  const txScope = txs.filter(inScope);
  const dOf = (s: string) => new Date(s + "T12:00:00");

  // account balances
  const accBalances = accs
    .filter((a) => !accountId || a.id === accountId)
    .map((a) => {
      let bal = n(a.initialBalance);
      for (const t of txScope) {
        if (t.financialAccountId !== a.id) continue;
        bal += t.type === "entrada" ? n(t.amount) : -n(t.amount);
      }
      for (const tr of trs) {
        if (entityId && tr.entityId && tr.entityId !== entityId) continue;
        if (tr.toAccountId === a.id) bal += n(tr.amount);
        if (tr.fromAccountId === a.id) bal -= n(tr.amount);
      }
      return { ...a, balance: bal };
    });

  const totalGeral = accBalances.reduce((a, b) => a + b.balance, 0);
  const saldoCaixa = accBalances.filter((a) => a.type === "caixa").reduce((a, b) => a + b.balance, 0);
  const saldoBanco = accBalances.filter((a) => a.type === "corrente" || a.type === "poupanca" || a.type === "aplicacao").reduce((a, b) => a + b.balance, 0);
  const saldoPix = accBalances.filter((a) => a.type === "pix").reduce((a, b) => a + b.balance, 0);
  const saldoOutros = totalGeral - saldoCaixa - saldoBanco - saldoPix;

  // month filter
  const mTx = txScope.filter((t) => {
    const d = dOf(t.date);
    if (d.getFullYear() !== year) return false;
    if (month && d.getMonth() + 1 !== month) return false;
    return true;
  });
  const receitasMes = mTx.filter((t) => t.type === "entrada").reduce((a, t) => a + n(t.amount), 0);
  const despesasMes = mTx.filter((t) => t.type === "saida").reduce((a, t) => a + n(t.amount), 0);

  // previoulsy: receitas/despesas previstas (open titles in month)
  const inMonth = (s: string | null) => {
    if (!s) return false;
    const d = dOf(s);
    if (d.getFullYear() !== year) return false;
    if (month && d.getMonth() + 1 !== month) return false;
    return true;
  };
  const paysOpen = pays.filter((p) => p.status !== "pago" && p.status !== "cancelado" && (!entityId || !p.entityId || p.entityId === entityId));
  const recsOpen = recs.filter((r) => r.status !== "recebido" && r.status !== "cancelado" && (!entityId || !r.entityId || r.entityId === entityId));
  const contasPagarTotal = paysOpen.reduce((a, p) => a + (n(p.amount) - n(p.paidAmount)), 0);
  const contasReceberTotal = recsOpen.reduce((a, r) => a + (n(r.amount) - n(r.receivedAmount)), 0);
  const receitasPrevistas = recs.filter((r) => inMonth(r.dueDate) && r.status !== "cancelado").reduce((a, r) => a + n(r.amount), 0);
  const despesasPrevistas = pays.filter((p) => inMonth(p.dueDate) && p.status !== "cancelado").reduce((a, p) => a + n(p.amount), 0);

  // wallets
  const byTx = new Map<number, { walletId: number; amount: number }[]>();
  for (const s of splits) {
    const arr = byTx.get(s.transactionId) ?? [];
    arr.push({ walletId: s.walletId, amount: n(s.amount) });
    byTx.set(s.transactionId, arr);
  }
  const walletData = wals.map((w) => {
    let recebido = 0;
    let utilizado = 0;
    for (const t of txScope) {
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
    return { id: w.id, name: w.name, color: w.color, inicial, recebido, utilizado, saldo: inicial + recebido - utilizado };
  });
  const totalReservado = walletData.filter((w) => w.name !== "Recursos Livres").reduce((a, w) => a + Math.max(0, w.saldo), 0);
  const recursosLivres = walletData.find((w) => w.name === "Recursos Livres")?.saldo ?? 0;

  // monthly evolution for year
  const monthly: { mes: number; receitas: number; despesas: number; resultado: number; saldoAcumulado: number }[] = [];
  // opening balance at start of year
  let opening = accs.filter((a) => !accountId || a.id === accountId).reduce((a, b) => a + n(b.initialBalance), 0);
  for (const t of txScope) {
    if (dOf(t.date).getFullYear() < year) opening += t.type === "entrada" ? n(t.amount) : -n(t.amount);
  }
  for (const tr of trs) {
    if (dOf(tr.date).getFullYear() < year) {
      if (!accountId) continue; // transfers net zero globally
      if (tr.toAccountId === accountId) opening += n(tr.amount);
      if (tr.fromAccountId === accountId) opening -= n(tr.amount);
    }
  }
  let acc = opening;
  for (let m = 1; m <= 12; m++) {
    const rec = txScope.filter((t) => { const d = dOf(t.date); return d.getFullYear() === year && d.getMonth() + 1 === m && t.type === "entrada"; }).reduce((a, t) => a + n(t.amount), 0);
    const des = txScope.filter((t) => { const d = dOf(t.date); return d.getFullYear() === year && d.getMonth() + 1 === m && t.type === "saida"; }).reduce((a, t) => a + n(t.amount), 0);
    acc += rec - des;
    monthly.push({ mes: m, receitas: rec, despesas: des, resultado: rec - des, saldoAcumulado: acc });
  }

  // expenses by category (month scope)
  const chartMap = new Map(charts.map((c) => [c.id, c]));
  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const expByCat = new Map<string, number>();
  for (const t of mTx.filter((t) => t.type === "saida")) {
    const c = t.chartAccountId ? chartMap.get(t.chartAccountId) : null;
    const key = c?.name ?? "Sem categoria";
    expByCat.set(key, (expByCat.get(key) ?? 0) + n(t.amount));
  }
  const despesasPorCategoria = [...expByCat.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 10);

  // budget vs realized (year)
  const budsYear = buds.filter((b) => b.year === year && (!entityId || !b.entityId || b.entityId === entityId));
  const orcReceitas = budsYear.filter((b) => charts.find((c) => c.id === b.chartAccountId)?.type === "receita").reduce((a, b) => a + n(b.budgetedAmount), 0);
  const orcDespesas = budsYear.filter((b) => charts.find((c) => c.id === b.chartAccountId)?.type === "despesa").reduce((a, b) => a + n(b.budgetedAmount), 0);
  const realReceitas = txScope.filter((t) => dOf(t.date).getFullYear() === year && t.type === "entrada").reduce((a, t) => a + n(t.amount), 0);
  const realDespesas = txScope.filter((t) => dOf(t.date).getFullYear() === year && t.type === "saida").reduce((a, t) => a + n(t.amount), 0);

  // cash vs bank evolution
  const caixaIds = new Set(accs.filter((a) => a.type === "caixa").map((a) => a.id));
  const evolucaoCaixaBanco = monthly.map((m) => {
    let caixa = accs.filter((a) => a.type === "caixa" && (!accountId || a.id === accountId)).reduce((a, b) => a + n(b.initialBalance), 0);
    let banco = accs.filter((a) => a.type !== "caixa" && (!accountId || a.id === accountId)).reduce((a, b) => a + n(b.initialBalance), 0);
    for (const t of txScope) {
      const d = dOf(t.date);
      if (d.getFullYear() > year || (d.getFullYear() === year && d.getMonth() + 1 > m.mes)) continue;
      if (d.getFullYear() < year - 5) continue;
      // only count up to this month of this year + all previous years
      if (d.getFullYear() === year && d.getMonth() + 1 > m.mes) continue;
      if (d.getFullYear() > year) continue;
      const v = t.type === "entrada" ? n(t.amount) : -n(t.amount);
      if (caixaIds.has(t.financialAccountId)) caixa += v;
      else banco += v;
    }
    for (const tr of trs) {
      const d = dOf(tr.date);
      if (d.getFullYear() > year || (d.getFullYear() === year && d.getMonth() + 1 > m.mes)) continue;
      const v = n(tr.amount);
      const fromCaixa = caixaIds.has(tr.fromAccountId);
      const toCaixa = caixaIds.has(tr.toAccountId);
      if (fromCaixa && !toCaixa) { caixa -= v; banco += v; }
      else if (!fromCaixa && toCaixa) { caixa += v; banco -= v; }
    }
    return { mes: m.mes, caixa, banco };
  });

  return Response.json({
    cards: {
      totalGeral, saldoCaixa, saldoBanco, saldoPix, saldoOutros,
      receitasMes, despesasMes, resultadoMes: receitasMes - despesasMes,
      totalReservado, recursosLivres,
      receitasPrevistas, despesasPrevistas,
      contasPagarTotal, contasReceberTotal,
      orcReceitas, orcDespesas, realReceitas, realDespesas,
    },
    monthly,
    walletData,
    despesasPorCategoria,
    evolucaoCaixaBanco,
    accounts: accBalances,
  });
}
