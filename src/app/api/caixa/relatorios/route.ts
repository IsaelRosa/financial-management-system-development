import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { db } from "@/db";
import { bankStatementImports, bankStatementLines, cashMovements, cashSessions, chartAccounts, financialAccounts, paymentMethods, transactions, users } from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { accountBalances } from "@/lib/finance";
import { businessToday, endOfBusinessDay, isISODate, startOfBusinessDay } from "@/lib/server-time";
import { CASH_OPERATIONS, isCashOperation, summarizeCash } from "@/lib/cash-rules";
import { operationLabel } from "@/lib/statements/operations";

export const dynamic = "force-dynamic";

const r2 = (v: number) => Math.round(v * 100) / 100;

export async function GET(req: Request) {
  const me = await requirePermission("cash.reports");
  if (me instanceof Response) return me;
  const url = new URL(req.url);
  const report = url.searchParams.get("report") ?? "movimentacoes-dia";
  const today = businessToday();
  const from = isISODate(url.searchParams.get("from")) ? String(url.searchParams.get("from")) : `${today.slice(0, 8)}01`;
  const to = isISODate(url.searchParams.get("to")) ? String(url.searchParams.get("to")) : today;
  const userId = url.searchParams.get("userId") ? Number(url.searchParams.get("userId")) : null;
  const chartId = url.searchParams.get("chartAccountId") ? Number(url.searchParams.get("chartAccountId")) : null;
  const type = url.searchParams.get("type");
  const operation = url.searchParams.get("operation");
  const accountId = url.searchParams.get("accountId") ? Number(url.searchParams.get("accountId")) : null;

  const [us, charts, accs, methods] = await Promise.all([
    db.select({ id: users.id, name: users.name }).from(users),
    db.select({ id: chartAccounts.id, name: chartAccounts.name }).from(chartAccounts),
    db.select({ id: financialAccounts.id, name: financialAccounts.name, type: financialAccounts.type }).from(financialAccounts),
    db.select({ id: paymentMethods.id, name: paymentMethods.name }).from(paymentMethods),
  ]);
  const uName = new Map(us.map((u) => [u.id, u.name]));
  const cName = new Map(charts.map((c) => [c.id, c.name]));
  const aName = new Map(accs.map((a) => [a.id, a.name]));
  const mName = new Map(methods.map((m) => [m.id, m.name]));
  const meta = { report, from, to };

  /* ---------- Relatórios baseados no Caixa Diário ---------- */
  if (["movimentacoes-dia", "entradas-saidas", "por-usuario", "fechamentos", "diferencas"].includes(report)) {
    const sConds = [gte(cashSessions.businessDate, from), lte(cashSessions.businessDate, to)];
    if (accountId) sConds.push(eq(cashSessions.financialAccountId, accountId));
    const sessions = await db.select().from(cashSessions).where(and(...sConds)).orderBy(asc(cashSessions.businessDate));
    const sMap = new Map(sessions.map((s) => [s.id, s]));
    const allMovs = sessions.length ? await db.select().from(cashMovements).where(inArray(cashMovements.sessionId, sessions.map((s) => s.id))).orderBy(asc(cashMovements.createdAt)) : [];

    if (report === "fechamentos" || report === "diferencas") {
      let rows = sessions.map((s) => {
        const sum = s.status === "fechado" && s.expectedBalance !== null
          ? { opening: Number(s.openingBalance), totalIn: Number(s.totalIn), totalOut: Number(s.totalOut), cashIn: Number(s.cashIn), cashOut: Number(s.cashOut), expected: Number(s.expectedBalance), count: s.movementCount ?? 0 }
          : summarizeCash(s.openingBalance, allMovs.filter((m) => m.sessionId === s.id));
        return {
          id: s.id,
          businessDate: s.businessDate,
          account: aName.get(s.financialAccountId) ?? "—",
          status: s.status,
          openedBy: uName.get(s.openedBy) ?? "—",
          openedAt: s.openedAt,
          closedBy: s.closedBy ? uName.get(s.closedBy) ?? "—" : null,
          closedAt: s.closedAt,
          opening: sum.opening,
          totalIn: sum.totalIn,
          totalOut: sum.totalOut,
          cashIn: sum.cashIn,
          cashOut: sum.cashOut,
          expected: sum.expected,
          counted: s.countedValue === null ? null : Number(s.countedValue),
          difference: s.difference === null ? null : Number(s.difference),
          justification: s.differenceJustification,
          closingNotes: s.closingNotes,
          count: sum.count,
          adjustmentsAfter: allMovs.filter((m) => m.sessionId === s.id && m.afterClosing).length,
        };
      });
      if (userId) rows = rows.filter((r) => sMap.get(r.id)?.openedBy === userId || sMap.get(r.id)?.closedBy === userId);
      if (report === "diferencas") rows = rows.filter((r) => r.status === "fechado" && Math.abs(r.difference ?? 0) >= 0.01);
      const closed = rows.filter((r) => r.status === "fechado");
      return Response.json({
        ...meta,
        rows,
        totals: {
          sessions: rows.length,
          closed: closed.length,
          totalIn: r2(rows.reduce((a, r) => a + r.totalIn, 0)),
          totalOut: r2(rows.reduce((a, r) => a + r.totalOut, 0)),
          differences: r2(closed.reduce((a, r) => a + (r.difference ?? 0), 0)),
          shortages: r2(closed.reduce((a, r) => a + Math.min(0, r.difference ?? 0), 0)),
          surpluses: r2(closed.reduce((a, r) => a + Math.max(0, r.difference ?? 0), 0)),
        },
      });
    }

    let movs = allMovs;
    if (userId) movs = movs.filter((m) => m.createdBy === userId);
    if (chartId) movs = movs.filter((m) => m.chartAccountId === chartId);
    if (type === "entrada" || type === "saida") movs = movs.filter((m) => m.type === type);
    if (operation) movs = movs.filter((m) => m.operation === operation);

    const rows = movs.map((m) => ({
      id: m.id,
      businessDate: sMap.get(m.sessionId)?.businessDate ?? "",
      createdAt: m.createdAt,
      sessionId: m.sessionId,
      sessionStatus: sMap.get(m.sessionId)?.status ?? "",
      kind: m.kind,
      afterClosing: m.afterClosing,
      type: m.type,
      operation: isCashOperation(m.operation) ? CASH_OPERATIONS[m.operation].label : m.operation,
      description: m.description,
      category: m.chartAccountId ? cName.get(m.chartAccountId) ?? "—" : "—",
      method: m.paymentMethodId ? mName.get(m.paymentMethodId) ?? "—" : "Dinheiro",
      isCash: m.isCash,
      amount: Number(m.amount),
      user: uName.get(m.createdBy) ?? "—",
      justification: m.justification,
    }));
    const tIn = r2(rows.filter((r) => r.type === "entrada").reduce((a, r) => a + r.amount, 0));
    const tOut = r2(rows.filter((r) => r.type === "saida").reduce((a, r) => a + r.amount, 0));

    if (report === "movimentacoes-dia") {
      const days = new Map<string, { date: string; entradas: number; saidas: number; count: number; status: string[] }>();
      for (const s of sessions) days.set(s.businessDate, { date: s.businessDate, entradas: 0, saidas: 0, count: 0, status: [] });
      for (const s of sessions) days.get(s.businessDate)!.status.push(s.status);
      for (const r of rows) {
        const d = days.get(r.businessDate) ?? { date: r.businessDate, entradas: 0, saidas: 0, count: 0, status: [] };
        if (r.type === "entrada") d.entradas = r2(d.entradas + r.amount);
        else d.saidas = r2(d.saidas + r.amount);
        d.count++;
        days.set(r.businessDate, d);
      }
      return Response.json({ ...meta, days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map((d) => ({ ...d, saldo: r2(d.entradas - d.saidas) })), rows, totals: { entradas: tIn, saidas: tOut, saldo: r2(tIn - tOut), count: rows.length } });
    }
    if (report === "por-usuario") {
      const byUser = new Map<string, { user: string; count: number; entradas: number; saidas: number; ajustes: number }>();
      for (const r of rows) {
        const u = byUser.get(r.user) ?? { user: r.user, count: 0, entradas: 0, saidas: 0, ajustes: 0 };
        u.count++;
        if (r.kind === "ajuste") u.ajustes++;
        if (r.type === "entrada") u.entradas = r2(u.entradas + r.amount);
        else u.saidas = r2(u.saidas + r.amount);
        byUser.set(r.user, u);
      }
      return Response.json({ ...meta, users: [...byUser.values()].sort((a, b) => b.count - a.count), rows, totals: { entradas: tIn, saidas: tOut, count: rows.length } });
    }
    // entradas-saidas
    const byOperation = new Map<string, { operation: string; type: string; count: number; total: number }>();
    for (const r of rows) {
      const k = `${r.type}|${r.operation}`;
      const o = byOperation.get(k) ?? { operation: r.operation, type: r.type, count: 0, total: 0 };
      o.count++;
      o.total = r2(o.total + r.amount);
      byOperation.set(k, o);
    }
    return Response.json({ ...meta, rows, byOperation: [...byOperation.values()], totals: { entradas: tIn, saidas: tOut, saldo: r2(tIn - tOut), count: rows.length } });
  }

  /* ---------- Extratos importados ---------- */
  if (report === "extratos") {
    const conds = [gte(bankStatementImports.createdAt, startOfBusinessDay(from)), lte(bankStatementImports.createdAt, endOfBusinessDay(to))];
    if (accountId) conds.push(eq(bankStatementImports.financialAccountId, accountId));
    if (userId) conds.push(eq(bankStatementImports.createdBy, userId));
    const rows = await db.select().from(bankStatementImports).where(and(...conds)).orderBy(asc(bankStatementImports.createdAt));
    const out = rows.map((r) => ({
      id: r.id,
      fileName: r.fileName,
      format: r.fileFormat,
      account: aName.get(r.financialAccountId) ?? "—",
      createdAt: r.createdAt,
      user: uName.get(r.createdBy) ?? "—",
      status: r.status,
      method: r.parseMethod,
      detected: r.totalDetected,
      imported: r.totalImported,
      ignored: r.totalIgnored,
      duplicates: r.totalDuplicates,
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
    }));
    return Response.json({
      ...meta,
      rows: out,
      totals: { files: out.length, detected: out.reduce((a, r) => a + r.detected, 0), imported: out.reduce((a, r) => a + r.imported, 0), ignored: out.reduce((a, r) => a + r.ignored, 0), duplicates: out.reduce((a, r) => a + r.duplicates, 0), errors: out.filter((r) => r.status === "erro").length },
    });
  }

  /* ---------- Conciliação bancária ---------- */
  if (report === "conciliacao") {
    const bankAccounts = accs.filter((a) => a.type !== "caixa" && (!accountId || a.id === accountId));
    const imports = await db.select().from(bankStatementImports).where(inArray(bankStatementImports.status, ["concluida", "concluida_inconsistencias", "em_revisao"]));
    const importIds = imports.filter((i) => bankAccounts.some((a) => a.id === i.financialAccountId)).map((i) => i.id);
    const impAcc = new Map(imports.map((i) => [i.id, i.financialAccountId]));
    const lines = importIds.length ? await db.select().from(bankStatementLines).where(and(inArray(bankStatementLines.importId, importIds), gte(bankStatementLines.date, from), lte(bankStatementLines.date, to))) : [];
    const txs = bankAccounts.length ? await db.select().from(transactions).where(and(inArray(transactions.financialAccountId, bankAccounts.map((a) => a.id)), eq(transactions.status, "ativo"), gte(transactions.date, from), lte(transactions.date, to))) : [];
    const balances = await accountBalances({ upToDate: to });

    const accountsOut = bankAccounts.map((a) => {
      const accLines = lines.filter((l) => impAcc.get(l.importId) === a.id);
      const accTx = txs.filter((t) => t.financialAccountId === a.id);
      const matchedTx = new Set<number>();
      for (const l of accLines) {
        if (l.transactionId) matchedTx.add(l.transactionId);
        if (l.duplicateOfTransactionId) matchedTx.add(l.duplicateOfTransactionId);
      }
      // linhas do extrato sem lançamento correspondente no sistema
      const pendingInBank = accLines.filter((l) => !l.transactionId && !l.duplicateOfTransactionId);
      // dedup por chave (o mesmo extrato importado duas vezes não deve contar em dobro)
      const seen = new Set<string>();
      const uniqueLines = accLines.filter((l) => (seen.has(l.dedupKey) ? false : (seen.add(l.dedupKey), true)));
      const onlyInSystem = accTx.filter((t) => !matchedTx.has(t.id));
      const withBalance = uniqueLines.filter((l) => l.balance !== null).sort((x, y) => x.date.localeCompare(y.date) || x.lineNumber - y.lineNumber);
      const lastStatement = withBalance.at(-1) ?? null;
      const sysBal = balances.find((b) => b.id === a.id)?.balance ?? 0;
      return {
        accountId: a.id,
        account: a.name,
        statementLines: uniqueLines.length,
        reconciled: uniqueLines.filter((l) => l.transactionId || l.duplicateOfTransactionId).length,
        pendingInBank: pendingInBank.map((l) => ({ id: l.id, date: l.date, description: l.description, type: l.type, operation: operationLabel(l.operation), amount: Number(l.amount), status: l.status, importId: l.importId })),
        onlyInSystem: onlyInSystem.map((t) => ({ id: t.id, date: t.date, description: t.description, type: t.type, amount: Number(t.amount), origin: t.origin })),
        statementIn: r2(uniqueLines.filter((l) => l.type === "entrada").reduce((x, l) => x + Number(l.amount), 0)),
        statementOut: r2(uniqueLines.filter((l) => l.type === "saida").reduce((x, l) => x + Number(l.amount), 0)),
        systemIn: r2(accTx.filter((t) => t.type === "entrada").reduce((x, t) => x + Number(t.amount), 0)),
        systemOut: r2(accTx.filter((t) => t.type === "saida").reduce((x, t) => x + Number(t.amount), 0)),
        lastStatementBalance: lastStatement ? { date: lastStatement.date, value: Number(lastStatement.balance) } : null,
        systemBalanceAtEnd: r2(sysBal),
      };
    });
    return Response.json({ ...meta, accounts: accountsOut });
  }

  return Response.json({ error: "Relatório inválido." }, { status: 400 });
}
