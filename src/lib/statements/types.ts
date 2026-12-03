import type { StatementOperation, TxType } from "./operations.ts";

export type ParsedLine = {
  lineNumber: number;
  date: string; // ISO aaaa-mm-dd
  description: string;
  type: TxType;
  operation: StatementOperation;
  amount: number; // sempre positivo
  balance: number | null;
  counterpart: string | null;
  bankTransactionId: string | null;
  raw: string;
  /** Observação para o usuário revisar (tipo inferido, conflito etc.) */
  reviewNote: string | null;
};

export type AccountInfo = { bank: string | null; agency: string | null; account: string | null };

export type ParsedStatement = {
  method: "pdf_texto" | "pdf_ocr" | "planilha" | "csv" | "texto" | "ofx";
  lines: ParsedLine[];
  account: AccountInfo;
  periodStart: string | null;
  periodEnd: string | null;
  warnings: string[];
};
