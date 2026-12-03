/** Tipos de operação reconhecidos em extratos bancários (compartilhado cliente/servidor). */

export type TxType = "entrada" | "saida";

export const STATEMENT_OPERATIONS = {
  pix_recebido: { label: "PIX recebido", type: "entrada" },
  transferencia_recebida: { label: "Transferência recebida", type: "entrada" },
  deposito: { label: "Depósito", type: "entrada" },
  recebimento_terceiros: { label: "Recebimento de terceiros", type: "entrada" },
  outros_creditos: { label: "Outros créditos", type: "entrada" },
  pix_enviado: { label: "PIX enviado", type: "saida" },
  transferencia_realizada: { label: "Transferência realizada", type: "saida" },
  saque: { label: "Saque", type: "saida" },
  pagamento: { label: "Pagamento", type: "saida" },
  tarifa: { label: "Tarifa bancária", type: "saida" },
  outros_debitos: { label: "Outros débitos", type: "saida" },
} as const satisfies Record<string, { label: string; type: TxType }>;

export type StatementOperation = keyof typeof STATEMENT_OPERATIONS;

export function isStatementOperation(v: unknown): v is StatementOperation {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(STATEMENT_OPERATIONS, v);
}

export function operationsFor(type: TxType): StatementOperation[] {
  return (Object.keys(STATEMENT_OPERATIONS) as StatementOperation[]).filter((k) => STATEMENT_OPERATIONS[k].type === type);
}

export function operationLabel(op: string | null | undefined): string {
  return op && isStatementOperation(op) ? STATEMENT_OPERATIONS[op].label : op ?? "—";
}

export const IMPORT_STATUS_LABELS: Record<string, { label: string; tone: string }> = {
  processando: { label: "Processando", tone: "blue" },
  em_revisao: { label: "Aguardando conferência", tone: "amber" },
  concluida: { label: "Importação concluída", tone: "green" },
  concluida_inconsistencias: { label: "Concluída com inconsistências", tone: "gold" },
  erro: { label: "Erro de leitura", tone: "red" },
  cancelada: { label: "Cancelada", tone: "slate" },
};

export const LINE_STATUS_LABELS: Record<string, { label: string; tone: string }> = {
  pendente: { label: "Nova", tone: "blue" },
  importada: { label: "Importada", tone: "green" },
  ignorada: { label: "Ignorada", tone: "slate" },
  duplicada: { label: "Possível duplicidade", tone: "red" },
};

export const ACCEPTED_EXTENSIONS = ["pdf", "xls", "xlsx", "csv", "txt", "ofx"] as const;
export type StatementFormat = (typeof ACCEPTED_EXTENSIONS)[number];
