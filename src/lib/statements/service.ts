import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, isNotNull, lte, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { bankStatementImports, bankStatementLines, chartAccounts, transactions } from "@/db/schema";
import { maskCPF, normalizeDescription, round2 } from "./normalize.ts";
import { buildHistoryIndex, suggestChartAccount } from "./suggest.ts";
import type { ParsedLine, ParsedStatement } from "./types.ts";

export const MAX_LINES_PER_IMPORT = 5000;
export const IGNORED_BEFORE = "Ignorada anteriormente";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");

/**
 * Chave de deduplicação. Prioriza o identificador bancário; sem ele usa
 * conta + data + tipo + valor + descrição normalizada. Linhas idênticas no mesmo
 * arquivo recebem índice de ocorrência (#1, #2…), para que dois lançamentos legítimos
 * iguais não sejam confundidos, mas a reimportação do mesmo arquivo seja detectada.
 */
export function baseDedup(accountId: number, l: Pick<ParsedLine, "bankTransactionId" | "date" | "type" | "amount" | "description">): string {
  if (l.bankTransactionId) return `id|${accountId}|${normalizeDescription(l.bankTransactionId)}|${l.type}|${Math.round(l.amount * 100)}`;
  return `v|${accountId}|${l.date}|${l.type}|${Math.round(l.amount * 100)}|${normalizeDescription(l.description)}`;
}

export type AnalyzedLine = ParsedLine & {
  originalDescription: string;
  dedupKey: string;
  status: "pendente" | "duplicada";
  duplicateReason: string | null;
  duplicateOfTransactionId: number | null;
  suggestedChartAccountId: number | null;
};

const fmt = (iso: string) => iso.split("-").reverse().join("/");
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export async function analyzeStatement(accountId: number, parsed: ParsedStatement, currentImportId?: number): Promise<AnalyzedLine[]> {
  const lines = parsed.lines.slice(0, MAX_LINES_PER_IMPORT);
  const occurrences = new Map<string, number>();
  const withKeys = lines.map((l) => {
    const base = baseDedup(accountId, l);
    const occ = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occ);
    return { line: l, dedupKey: hash(`${base}#${occ}`) };
  });
  const keys = withKeys.map((w) => w.dedupKey);
  const bankIds = [...new Set(lines.map((l) => l.bankTransactionId).filter((x): x is string => !!x))];
  const dates = lines.map((l) => l.date).sort();

  const [byKey, byExternal, sameWindow, pendingElsewhere, charts, history, ignoredBefore] = await Promise.all([
    keys.length ? db.select({ id: transactions.id, date: transactions.date, dedupKey: transactions.dedupKey, status: transactions.status }).from(transactions).where(inArray(transactions.dedupKey, keys)) : [],
    bankIds.length
      ? db.select({ id: transactions.id, date: transactions.date, externalId: transactions.externalId, type: transactions.type, amount: transactions.amount }).from(transactions).where(and(eq(transactions.financialAccountId, accountId), inArray(transactions.externalId, bankIds)))
      : [],
    dates.length
      ? db.select({ id: transactions.id, date: transactions.date, type: transactions.type, amount: transactions.amount, description: transactions.description, dedupKey: transactions.dedupKey }).from(transactions).where(and(eq(transactions.financialAccountId, accountId), eq(transactions.status, "ativo"), gte(transactions.date, dates[0]), lte(transactions.date, dates[dates.length - 1])))
      : [],
    keys.length
      ? db
          .select({ importId: bankStatementLines.importId, dedupKey: bankStatementLines.dedupKey })
          .from(bankStatementLines)
          .innerJoin(bankStatementImports, eq(bankStatementImports.id, bankStatementLines.importId))
          .where(and(inArray(bankStatementLines.dedupKey, keys), eq(bankStatementImports.status, "em_revisao"), currentImportId ? ne(bankStatementImports.id, currentImportId) : sql`true`))
      : [],
    db.select({ id: chartAccounts.id, name: chartAccounts.name, type: chartAccounts.type, active: chartAccounts.active }).from(chartAccounts),
    db.select({ description: transactions.description, type: transactions.type, chartAccountId: transactions.chartAccountId }).from(transactions).where(and(isNotNull(transactions.chartAccountId), eq(transactions.status, "ativo"))).orderBy(desc(transactions.id)).limit(3000),
    // Linhas que o usuário já decidiu ignorar em importações concluídas
    keys.length
      ? db
          .select({ importId: bankStatementLines.importId, dedupKey: bankStatementLines.dedupKey })
          .from(bankStatementLines)
          .innerJoin(bankStatementImports, eq(bankStatementImports.id, bankStatementLines.importId))
          .where(and(inArray(bankStatementLines.dedupKey, keys), eq(bankStatementLines.status, "ignorada"), inArray(bankStatementImports.status, ["concluida", "concluida_inconsistencias"])))
      : [],
  ]);
  const ignoredMap = new Map(ignoredBefore.map((p) => [p.dedupKey, p.importId]));

  const keyMap = new Map(byKey.map((t) => [t.dedupKey, t]));
  const usedWeak = new Set<number>([...byKey.map((t) => t.id), ...byExternal.map((t) => t.id)]);
  const historyIndex = buildHistoryIndex(history);
  const pendingMap = new Map(pendingElsewhere.map((p) => [p.dedupKey, p.importId]));

  return withKeys.map(({ line, dedupKey }) => {
    let status: AnalyzedLine["status"] = "pendente";
    let reason: string | null = null;
    let dupId: number | null = null;

    const exact = keyMap.get(dedupKey);
    const ext = line.bankTransactionId ? byExternal.find((t) => t.externalId === line.bankTransactionId && t.type === line.type && Math.abs(Number(t.amount) - line.amount) < 0.005) : undefined;
    if (exact) {
      status = "duplicada";
      dupId = exact.id;
      reason = `Já importada anteriormente: lançamento #${exact.id} de ${fmt(exact.date)}${exact.status !== "ativo" ? ` (${exact.status})` : ""}.`;
    } else if (ext) {
      status = "duplicada";
      dupId = ext.id;
      reason = `Mesmo identificador bancário (${line.bankTransactionId}) do lançamento #${ext.id} de ${fmt(ext.date)}.`;
    } else {
      // Possível duplicidade com lançamento manual: mesma conta, data, tipo e valor (pareamento 1:1).
      const weak = sameWindow.find((t) => !usedWeak.has(t.id) && t.date === line.date && t.type === line.type && Math.abs(Number(t.amount) - line.amount) < 0.005);
      if (weak) {
        usedWeak.add(weak.id);
        status = "duplicada";
        dupId = weak.id;
        reason = `Possível duplicidade: lançamento #${weak.id} "${weak.description.slice(0, 60)}" com mesma data (${fmt(line.date)}) e valor (${brl(line.amount)}).`;
      } else if (pendingMap.has(dedupKey)) {
        status = "duplicada";
        reason = `A mesma movimentação consta na importação #${pendingMap.get(dedupKey)}, ainda em conferência.`;
      }
    }

    const masked = maskCPF(line.description);
    let reviewNote = line.reviewNote;
    if (status === "pendente" && ignoredMap.has(dedupKey)) {
      reviewNote = `${IGNORED_BEFORE} na importação #${ignoredMap.get(dedupKey)} — confira antes de importar.${reviewNote ? ` ${reviewNote}` : ""}`;
    }
    return {
      ...line,
      reviewNote,
      amount: round2(line.amount),
      description: masked,
      counterpart: line.counterpart ? maskCPF(line.counterpart) : null,
      originalDescription: line.description,
      dedupKey,
      status,
      duplicateReason: reason,
      duplicateOfTransactionId: dupId,
      suggestedChartAccountId: suggestChartAccount(line, charts, historyIndex),
    };
  });
}

export function lineRows(importId: number, analyzed: AnalyzedLine[]) {
  return analyzed.map((l) => ({
    importId,
    lineNumber: l.lineNumber,
    date: l.date,
    description: l.description,
    originalDescription: l.originalDescription.slice(0, 1000),
    type: l.type,
    operation: l.operation,
    amount: l.amount.toFixed(2),
    balance: l.balance === null ? null : l.balance.toFixed(2),
    counterpart: l.counterpart?.slice(0, 180) ?? null,
    bankTransactionId: l.bankTransactionId?.slice(0, 120) ?? null,
    dedupKey: l.dedupKey,
    suggestedChartAccountId: l.suggestedChartAccountId,
    chartAccountId: l.suggestedChartAccountId,
    status: l.status,
    duplicateReason: l.duplicateReason,
    duplicateOfTransactionId: l.duplicateOfTransactionId,
    reviewNote: l.reviewNote,
    rawText: l.raw.slice(0, 2000),
  }));
}
