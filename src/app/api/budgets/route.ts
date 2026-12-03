import { db } from "@/db";
import { budgets, chartAccounts, chartGroups, transactions } from "@/db/schema";
import { and, eq } from "drizzle-orm";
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
  const entityId = url.searchParams.get("entityId") ? Number(url.searchParams.get("entityId")) : null;

  const [buds, charts, groups, txs] = await Promise.all([
    db.select().from(budgets),
    db.select().from(chartAccounts),
    db.select().from(chartGroups),
    db.select().from(transactions).where(eq(transactions.status, "ativo")),
  ]);
  const yb = buds.filter((b) => b.year === year && (!entityId || !b.entityId || b.entityId === entityId));
  const gMap = new Map(groups.map((g) => [g.id, g]));

  const realized = (chartId: number, month?: number) => {
    return txs
      .filter((t) => {
        if (t.chartAccountId !== chartId) return false;
        if (entityId && t.entityId && t.entityId !== entityId) return false;
        const d = new Date(t.date + "T12:00:00");
        if (d.getFullYear() !== year) return false;
        if (month && d.getMonth() + 1 !== month) return false;
        return true;
      })
      .reduce((a, t) => a + n(t.amount), 0);
  };
  const budgeted = (chartId: number, month?: number) => {
    return yb
      .filter((b) => b.chartAccountId === chartId && (!month || b.month === month))
      .reduce((a, b) => a + n(b.budgetedAmount), 0);
  };

  const rows = charts
    .filter((c) => c.active)
    .map((c) => {
      const months = Array.from({ length: 12 }, (_, i) => {
        const m = i + 1;
        const orc = budgeted(c.id, m);
        const real = realized(c.id, m);
        return { mes: m, orcado: orc, realizado: real, diferenca: real - orc, percentual: orc > 0 ? (real / orc) * 100 : real > 0 ? 100 : 0 };
      });
      const orcTotal = months.reduce((a, m) => a + m.orcado, 0);
      const realTotal = months.reduce((a, m) => a + m.realizado, 0);
      return {
        id: c.id,
        code: c.code,
        name: c.name,
        type: c.type,
        groupName: c.groupId ? gMap.get(c.groupId)?.name ?? null : null,
        months,
        orcTotal,
        realTotal,
        diferenca: realTotal - orcTotal,
        percentual: orcTotal > 0 ? (realTotal / orcTotal) * 100 : realTotal > 0 ? 100 : 0,
      };
    });

  const totOrcRec = rows.filter((r) => r.type === "receita").reduce((a, r) => a + r.orcTotal, 0);
  const totRealRec = rows.filter((r) => r.type === "receita").reduce((a, r) => a + r.realTotal, 0);
  const totOrcDes = rows.filter((r) => r.type === "despesa").reduce((a, r) => a + r.orcTotal, 0);
  const totRealDes = rows.filter((r) => r.type === "despesa").reduce((a, r) => a + r.realTotal, 0);

  const monthly = Array.from({ length: 12 }, (_, i) => {
    const m = i + 1;
    const orcR = yb.filter((b) => b.month === m && charts.find((c) => c.id === b.chartAccountId)?.type === "receita").reduce((a, b) => a + n(b.budgetedAmount), 0);
    const orcD = yb.filter((b) => b.month === m && charts.find((c) => c.id === b.chartAccountId)?.type === "despesa").reduce((a, b) => a + n(b.budgetedAmount), 0);
    const realR = txs.filter((t) => { const d = new Date(t.date + "T12:00:00"); return d.getFullYear() === year && d.getMonth() + 1 === m && t.type === "entrada" && (!entityId || !t.entityId || t.entityId === entityId); }).reduce((a, t) => a + n(t.amount), 0);
    const realD = txs.filter((t) => { const d = new Date(t.date + "T12:00:00"); return d.getFullYear() === year && d.getMonth() + 1 === m && t.type === "saida" && (!entityId || !t.entityId || t.entityId === entityId); }).reduce((a, t) => a + n(t.amount), 0);
    return { mes: m, orcReceitas: orcR, realReceitas: realR, orcDespesas: orcD, realDespesas: realD };
  });

  // alerts
  const alerts: { level: string; message: string }[] = [];
  for (const r of rows) {
    if (r.type === "despesa" && r.orcTotal > 0 && r.realTotal > r.orcTotal) {
      alerts.push({ level: "danger", message: `Despesa "${r.name}" ultrapassou o orçamento em R$ ${(r.realTotal - r.orcTotal).toFixed(2)} (${r.percentual.toFixed(1)}%).` });
    }
    if (r.type === "receita" && r.orcTotal > 0 && r.realTotal < r.orcTotal * 0.7) {
      alerts.push({ level: "warning", message: `Receita "${r.name}" atingiu apenas ${r.percentual.toFixed(1)}% da meta.` });
    }
  }

  return Response.json({
    rows,
    monthly,
    totals: { totOrcRec, totRealRec, totOrcDes, totRealDes, resultadoOrc: totOrcRec - totOrcDes, resultadoReal: totRealRec - totRealDes },
    alerts: alerts.slice(0, 20),
  });
}

export async function POST(req: Request) {
  const me = await getSessionUser();
  if (!me || !canWrite(me.role)) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const { year, chartAccountId, month, budgetedAmount, entityId, replicate } = body as {
    year: number; chartAccountId: number; month: number; budgetedAmount: number; entityId?: number | null; replicate?: boolean;
  };
  if (!year || !chartAccountId || !month || budgetedAmount === undefined)
    return Response.json({ error: "Informe ano, conta, mês e valor." }, { status: 400 });

  const months = replicate ? Array.from({ length: 12 }, (_, i) => i + 1) : [month];
  for (const m of months) {
    const existing = await db.select().from(budgets).where(
      and(eq(budgets.year, Number(year)), eq(budgets.chartAccountId, Number(chartAccountId)), eq(budgets.month, Number(m)))
    ).limit(1);
    if (existing[0]) {
      await db.update(budgets).set({ budgetedAmount: String(budgetedAmount), entityId: entityId || null }).where(eq(budgets.id, existing[0].id));
    } else {
      await db.insert(budgets).values({ year: Number(year), chartAccountId: Number(chartAccountId), month: Number(m), budgetedAmount: String(budgetedAmount), entityId: entityId || null });
    }
  }
  await audit(me.id, "upsert", "budgets", null, null, body);
  return Response.json({ ok: true });
}
