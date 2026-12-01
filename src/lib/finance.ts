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
} from "@/db/schema";
import { and, eq, gte, lte, sql } from "drizzle-orm";

export const n = (v: unknown): number => {
  if (v === null || v === undefined) return 0;
  if (typeof v === "number") return v;
  const x = parseFloat(String(v));
  return Number.isFinite(x) ? x : 0;
};

export async function accountBalances(opts?: {
  entityId?: number | null;
  upToDate?: string | null;
}) {
  const accs = await db.select().from(financialAccounts);
  const txs = await db.select().from(transactions).where(eq(transactions.status, "ativo"));
  const trs = await db.select().from(transfers);
  const upTo = opts?.upToDate ? new Date(opts.upToDate + "T23:59:59") : null;

  return accs
    .filter((a) => !opts?.entityId || !a.entityId || a.entityId === opts.entityId)
    .map((a) => {
      let bal = n(a.initialBalance);
      let entradas = 0;
      let saidas = 0;
      let tin = 0;
      let tout = 0;
      for (const t of txs) {
        if (t.financialAccountId !== a.id) continue;
        if (upTo && new Date(t.date + "T12:00:00") > upTo) continue;
        if (opts?.entityId && t.entityId && t.entityId !== opts.entityId) continue;
        const v = n(t.amount);
        if (t.type === "entrada") {
          bal += v;
          entradas += v;
        } else {
          bal -= v;
          saidas += v;
        }
      }
      for (const tr of trs) {
        if (upTo && new Date(tr.date + "T12:00:00") > upTo) continue;
        if (opts?.entityId && tr.entityId && tr.entityId !== opts.entityId) continue;
        const v = n(tr.amount);
        if (tr.toAccountId === a.id) {
          bal += v;
          tin += v;
        }
        if (tr.fromAccountId === a.id) {
          bal -= v;
          tout += v;
        }
      }
      return {
        ...a,
        initialBalanceNum: n(a.initialBalance),
        entradas,
        saidas,
        transferIn: tin,
        transferOut: tout,
        balance: bal,
      };
    });
}

export async function walletBalances(opts?: { entityId?: number | null; upToDate?: string | null }) {
  const ws = await db.select().from(wallets);
  const txs = await db.select().from(transactions).where(eq(transactions.status, "ativo"));
  const splits = await db.select().from(transactionSplits);
  const upTo = opts?.upToDate ? new Date(opts.upToDate + "T23:59:59") : null;
  const byTx = new Map<number, { walletId: number; amount: number }[]>();
  for (const s of splits) {
    const arr = byTx.get(s.transactionId) ?? [];
    arr.push({ walletId: s.walletId, amount: n(s.amount) });
    byTx.set(s.transactionId, arr);
  }
  return ws
    .filter((w) => !opts?.entityId || !w.entityId || w.entityId === opts.entityId)
    .map((w) => {
      let recebido = 0;
      let utilizado = 0;
      for (const t of txs) {
        if (upTo && new Date(t.date + "T12:00:00") > upTo) continue;
        if (opts?.entityId && t.entityId && t.entityId !== opts.entityId) continue;
        const v = n(t.amount);
        const sp = byTx.get(t.id);
        if (t.type === "entrada") {
          if (sp && sp.length > 0) {
            for (const s of sp) if (s.walletId === w.id) recebido += s.amount;
          } else if (t.walletId === w.id) {
            recebido += v;
          } else if (!t.walletId && w.name === "Recursos Livres") {
            recebido += v;
          }
        } else {
          if (t.walletId === w.id) utilizado += v;
          else if (!t.walletId && w.name === "Recursos Livres") utilizado += v;
        }
      }
      const inicial = n(w.initialBalance);
      return {
        ...w,
        initialBalanceNum: inicial,
        recebido,
        utilizado,
        transferido: 0,
        balance: inicial + recebido - utilizado,
      };
    });
}
