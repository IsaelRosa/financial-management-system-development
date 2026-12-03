/** Regras puras do Caixa Diário (compartilhadas entre cliente e servidor). */

export type CashType = "entrada" | "saida";

export const CASH_OPERATIONS = {
  recebimento_dinheiro: { label: "Recebimento em dinheiro", type: "entrada" },
  recebimento_clientes: { label: "Recebimento de clientes", type: "entrada" },
  recebimento_servicos: { label: "Recebimento de serviços", type: "entrada" },
  outras_entradas: { label: "Outras entradas", type: "entrada" },
  pagamento_dinheiro: { label: "Pagamento em dinheiro", type: "saida" },
  despesas_operacionais: { label: "Despesas operacionais", type: "saida" },
  retirada: { label: "Retirada", type: "saida" },
  outras_saidas: { label: "Outras saídas", type: "saida" },
  ajuste_entrada: { label: "Ajuste (entrada)", type: "entrada" },
  ajuste_saida: { label: "Ajuste (saída)", type: "saida" },
} as const satisfies Record<string, { label: string; type: CashType }>;

export type CashOperation = keyof typeof CASH_OPERATIONS;

export function isCashOperation(v: unknown): v is CashOperation {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(CASH_OPERATIONS, v);
}

/** Operações disponíveis para lançamentos comuns (ajustes são exclusivos do administrador). */
export function cashOperationsFor(type: CashType, includeAdjust = false): CashOperation[] {
  return (Object.keys(CASH_OPERATIONS) as CashOperation[]).filter((k) => CASH_OPERATIONS[k].type === type && (includeAdjust || !k.startsWith("ajuste_")));
}

export function cashOperationLabel(op: string): string {
  return isCashOperation(op) ? CASH_OPERATIONS[op].label : op;
}

/** Forma de pagamento em espécie (afeta o saldo físico da gaveta). */
export function isCashMethodName(name: string | null | undefined): boolean {
  if (!name) return true; // sem forma informada = dinheiro
  return /dinheiro|esp[eé]cie/i.test(name);
}

export type MovementLike = { type: string; amount: number | string; isCash: boolean; afterClosing?: boolean; createdBy?: number };

export type CashSummary = {
  opening: number;
  totalIn: number;
  totalOut: number;
  cashIn: number;
  cashOut: number;
  otherIn: number;
  otherOut: number;
  expected: number;
  count: number;
};

const cents = (v: number | string) => Math.round(Number(v) * 100);

/**
 * SALDO ESPERADO (em dinheiro) = SALDO INICIAL + ENTRADAS EM DINHEIRO − SAÍDAS EM DINHEIRO.
 * Movimentações em PIX/cartão/transferência aparecem nos totais, mas não alteram a gaveta.
 * Ajustes posteriores ao fechamento (afterClosing) não entram no fechamento do dia.
 * Cálculo em centavos inteiros para evitar erros de ponto flutuante.
 */
export function summarizeCash(openingBalance: number | string, movements: MovementLike[]): CashSummary {
  let tin = 0, tout = 0, cin = 0, cout = 0, count = 0;
  for (const m of movements) {
    if (m.afterClosing) continue;
    const v = cents(m.amount);
    count++;
    if (m.type === "entrada") {
      tin += v;
      if (m.isCash) cin += v;
    } else {
      tout += v;
      if (m.isCash) cout += v;
    }
  }
  const op = cents(openingBalance);
  return {
    opening: op / 100,
    totalIn: tin / 100,
    totalOut: tout / 100,
    cashIn: cin / 100,
    cashOut: cout / 100,
    otherIn: (tin - cin) / 100,
    otherOut: (tout - cout) / 100,
    expected: (op + cin - cout) / 100,
    count,
  };
}

export function closingDifference(counted: number, expected: number): number {
  return (Math.round(counted * 100) - Math.round(expected * 100)) / 100;
}

export const MIN_JUSTIFICATION = 10;
