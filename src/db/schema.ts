import {
  pgTable,
  serial,
  varchar,
  text,
  numeric,
  integer,
  timestamp,
  date,
  boolean,
  index,
  uniqueIndex,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 150 }).notNull(),
  username: varchar("username", { length: 80 }).notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: varchar("role", { length: 30 }).notNull().default("financeiro"),
  active: boolean("active").notNull().default(true),
  // Permissão individual: perfis operacionais (secretaria) só registram saídas no caixa se habilitado.
  cashOutAllowed: boolean("cash_out_allowed").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

export const sessions = pgTable("sessions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const entities = pgTable("entities", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 180 }).notNull(),
  shortName: varchar("short_name", { length: 60 }),
  cnpj: varchar("cnpj", { length: 30 }),
  active: boolean("active").notNull().default(true),
});

export const financialAccounts = pgTable("financial_accounts", {
  id: serial("id").primaryKey(),
  entityId: integer("entity_id"),
  name: varchar("name", { length: 150 }).notNull(),
  bank: varchar("bank", { length: 120 }),
  agency: varchar("agency", { length: 30 }),
  accountNumber: varchar("account_number", { length: 60 }),
  type: varchar("type", { length: 30 }).notNull().default("corrente"),
  initialBalance: numeric("initial_balance", { precision: 14, scale: 2 })
    .notNull()
    .default("0"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
});

export const chartGroups = pgTable("chart_groups", {
  id: serial("id").primaryKey(),
  type: varchar("type", { length: 20 }).notNull(),
  code: varchar("code", { length: 20 }),
  name: varchar("name", { length: 150 }).notNull(),
  active: boolean("active").notNull().default(true),
});

export const chartAccounts = pgTable("chart_accounts", {
  id: serial("id").primaryKey(),
  groupId: integer("group_id"),
  type: varchar("type", { length: 20 }).notNull(),
  code: varchar("code", { length: 20 }),
  name: varchar("name", { length: 180 }).notNull(),
  active: boolean("active").notNull().default(true),
});

export const wallets = pgTable("wallets", {
  id: serial("id").primaryKey(),
  entityId: integer("entity_id"),
  name: varchar("name", { length: 150 }).notNull(),
  description: text("description"),
  color: varchar("color", { length: 20 }).notNull().default("#0ea5e9"),
  initialBalance: numeric("initial_balance", { precision: 14, scale: 2 })
    .notNull()
    .default("0"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
});

export const paymentMethods = pgTable("payment_methods", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 80 }).notNull(),
  active: boolean("active").notNull().default(true),
});

export const contacts = pgTable("contacts", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 180 }).notNull(),
  kind: varchar("kind", { length: 40 }).notNull().default("fornecedor"),
  document: varchar("document", { length: 40 }),
  phone: varchar("phone", { length: 40 }),
  email: varchar("email", { length: 120 }),
  active: boolean("active").notNull().default(true),
});

export const transactions = pgTable("transactions", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  type: varchar("type", { length: 20 }).notNull(),
  entityId: integer("entity_id"),
  groupId: integer("group_id"),
  chartAccountId: integer("chart_account_id"),
  description: text("description").notNull(),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  paymentMethodId: integer("payment_method_id"),
  financialAccountId: integer("financial_account_id").notNull(),
  walletId: integer("wallet_id"),
  contactId: integer("contact_id"),
  documentNumber: varchar("document_number", { length: 80 }),
  attachmentUrl: text("attachment_url"),
  notes: text("notes"),
  status: varchar("status", { length: 20 }).notNull().default("ativo"),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  // Origem do lançamento: manual | caixa_diario | importacao_extrato
  origin: varchar("origin", { length: 30 }).notNull().default("manual"),
  // Registro de origem (cash_movements.id ou bank_statement_imports.id)
  originRefId: integer("origin_ref_id"),
  // Identificador bancário da transação (FITID / documento / end-to-end)
  externalId: varchar("external_id", { length: 120 }),
  // Chave de deduplicação de importações (única quando preenchida)
  dedupKey: varchar("dedup_key", { length: 100 }),
}, (t) => [
  uniqueIndex("transactions_dedup_key_uq").on(t.dedupKey).where(sql`${t.dedupKey} is not null`),
  index("transactions_account_date_idx").on(t.financialAccountId, t.date),
  index("transactions_origin_idx").on(t.origin, t.originRefId),
]);

export const transactionSplits = pgTable("transaction_splits", {
  id: serial("id").primaryKey(),
  transactionId: integer("transaction_id").notNull(),
  walletId: integer("wallet_id").notNull(),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
});

export const transfers = pgTable("transfers", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  fromAccountId: integer("from_account_id").notNull(),
  toAccountId: integer("to_account_id").notNull(),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  description: text("description"),
  entityId: integer("entity_id"),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const cashClosings = pgTable("cash_closings", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  financialAccountId: integer("financial_account_id").notNull(),
  systemBalance: numeric("system_balance", { precision: 14, scale: 2 }).notNull(),
  countedValue: numeric("counted_value", { precision: 14, scale: 2 }).notNull(),
  difference: numeric("difference", { precision: 14, scale: 2 }).notNull(),
  justification: text("justification"),
  responsible: varchar("responsible", { length: 150 }),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const payables = pgTable("payables", {
  id: serial("id").primaryKey(),
  contactId: integer("contact_id"),
  entityId: integer("entity_id"),
  description: text("description").notNull(),
  chartAccountId: integer("chart_account_id"),
  walletId: integer("wallet_id"),
  financialAccountId: integer("financial_account_id"),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  paidAmount: numeric("paid_amount", { precision: 14, scale: 2 })
    .notNull()
    .default("0"),
  dueDate: date("due_date").notNull(),
  paymentDate: date("payment_date"),
  status: varchar("status", { length: 20 }).notNull().default("pendente"),
  installmentsTotal: integer("installments_total").notNull().default(1),
  installmentNumber: integer("installment_number").notNull().default(1),
  parentId: integer("parent_id"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const receivables = pgTable("receivables", {
  id: serial("id").primaryKey(),
  contactId: integer("contact_id"),
  entityId: integer("entity_id"),
  description: text("description").notNull(),
  chartAccountId: integer("chart_account_id"),
  walletId: integer("wallet_id"),
  financialAccountId: integer("financial_account_id"),
  paymentMethodId: integer("payment_method_id"),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  receivedAmount: numeric("received_amount", { precision: 14, scale: 2 })
    .notNull()
    .default("0"),
  dueDate: date("due_date").notNull(),
  receiptDate: date("receipt_date"),
  status: varchar("status", { length: 20 }).notNull().default("pendente"),
  installmentsTotal: integer("installments_total").notNull().default(1),
  installmentNumber: integer("installment_number").notNull().default(1),
  parentId: integer("parent_id"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const budgets = pgTable("budgets", {
  id: serial("id").primaryKey(),
  year: integer("year").notNull(),
  entityId: integer("entity_id"),
  chartAccountId: integer("chart_account_id").notNull(),
  month: integer("month").notNull(),
  budgetedAmount: numeric("budgeted_amount", { precision: 14, scale: 2 }).notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const auditLogs = pgTable("audit_logs", {
  id: serial("id").primaryKey(),
  userId: integer("user_id"),
  action: varchar("action", { length: 60 }).notNull(),
  tableName: varchar("table_name", { length: 60 }),
  recordId: integer("record_id"),
  oldData: text("old_data"),
  newData: text("new_data"),
  justification: text("justification"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const systemSettings = pgTable("system_settings", {
  id: serial("id").primaryKey(),
  key: varchar("key", { length: 80 }).notNull().unique(),
  value: text("value"),
});

// Controle das migrations SQL aplicadas por scripts/migrate.mjs
export const appMigrations = pgTable("app_migrations", {
  name: text("name").primaryKey(),
  checksum: text("checksum").notNull(),
  appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
});

/* ------------------------------------------------------------------ */
/* Caixa Diário                                                        */
/* ------------------------------------------------------------------ */

// Um "caixa" é uma conta financeira do tipo `caixa`. Cada abertura gera uma sessão.
export const cashSessions = pgTable("cash_sessions", {
  id: serial("id").primaryKey(),
  financialAccountId: integer("financial_account_id").notNull(),
  businessDate: date("business_date").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("aberto"), // aberto | fechado
  openingBalance: numeric("opening_balance", { precision: 14, scale: 2 }).notNull(),
  systemBalanceAtOpening: numeric("system_balance_at_opening", { precision: 14, scale: 2 }),
  openingNotes: text("opening_notes"),
  openedBy: integer("opened_by").notNull(),
  openedAt: timestamp("opened_at").notNull().defaultNow(),
  // Snapshot do fechamento (imutável após fechar)
  totalIn: numeric("total_in", { precision: 14, scale: 2 }),
  totalOut: numeric("total_out", { precision: 14, scale: 2 }),
  cashIn: numeric("cash_in", { precision: 14, scale: 2 }),
  cashOut: numeric("cash_out", { precision: 14, scale: 2 }),
  expectedBalance: numeric("expected_balance", { precision: 14, scale: 2 }),
  countedValue: numeric("counted_value", { precision: 14, scale: 2 }),
  difference: numeric("difference", { precision: 14, scale: 2 }),
  movementCount: integer("movement_count"),
  closingNotes: text("closing_notes"),
  differenceJustification: text("difference_justification"),
  closedBy: integer("closed_by"),
  closedAt: timestamp("closed_at"),
  cashClosingId: integer("cash_closing_id"),
  version: integer("version").notNull().default(1),
}, (t) => [
  uniqueIndex("cash_sessions_account_date_uq").on(t.financialAccountId, t.businessDate),
  uniqueIndex("cash_sessions_one_open_uq").on(t.financialAccountId).where(sql`${t.status} = 'aberto'`),
  index("cash_sessions_status_idx").on(t.status),
  check("cash_sessions_status_ck", sql`${t.status} in ('aberto', 'fechado')`),
  check("cash_sessions_opening_ck", sql`${t.openingBalance} >= 0`),
]);

// Movimentações do caixa: somente inserção (append-only). Correções = novo registro kind='ajuste'.
export const cashMovements = pgTable("cash_movements", {
  id: serial("id").primaryKey(),
  sessionId: integer("session_id").notNull(),
  kind: varchar("kind", { length: 20 }).notNull().default("lancamento"), // lancamento | ajuste
  type: varchar("type", { length: 20 }).notNull(), // entrada | saida
  operation: varchar("operation", { length: 40 }).notNull(),
  description: text("description").notNull(),
  chartAccountId: integer("chart_account_id"),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  paymentMethodId: integer("payment_method_id"),
  isCash: boolean("is_cash").notNull().default(true),
  financialAccountId: integer("financial_account_id").notNull(),
  contactId: integer("contact_id"),
  notes: text("notes"),
  createdBy: integer("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  transactionId: integer("transaction_id"),
  adjustsMovementId: integer("adjusts_movement_id"),
  afterClosing: boolean("after_closing").notNull().default(false),
  justification: text("justification"),
}, (t) => [
  index("cash_movements_session_idx").on(t.sessionId),
  index("cash_movements_user_idx").on(t.createdBy),
  check("cash_movements_amount_ck", sql`${t.amount} > 0`),
  check("cash_movements_type_ck", sql`${t.type} in ('entrada', 'saida')`),
  check("cash_movements_kind_ck", sql`${t.kind} in ('lancamento', 'ajuste')`),
]);

export const cashMovementAttachments = pgTable("cash_movement_attachments", {
  id: serial("id").primaryKey(),
  movementId: integer("movement_id").notNull(),
  fileName: varchar("file_name", { length: 255 }).notNull(),
  storedPath: text("stored_path").notNull(),
  mimeType: varchar("mime_type", { length: 80 }).notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  sha256: varchar("sha256", { length: 64 }).notNull(),
  uploadedBy: integer("uploaded_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [index("cash_mov_att_movement_idx").on(t.movementId)]);

/* ------------------------------------------------------------------ */
/* Importação de Extratos Bancários                                   */
/* ------------------------------------------------------------------ */

export const bankStatementImports = pgTable("bank_statement_imports", {
  id: serial("id").primaryKey(),
  financialAccountId: integer("financial_account_id").notNull(),
  entityId: integer("entity_id"),
  fileName: varchar("file_name", { length: 255 }).notNull(),
  storedPath: text("stored_path").notNull(),
  fileFormat: varchar("file_format", { length: 10 }).notNull(), // pdf | xls | xlsx | csv | txt | ofx
  fileSize: integer("file_size").notNull(),
  fileHash: varchar("file_hash", { length: 64 }).notNull(),
  // processando | em_revisao | concluida | concluida_inconsistencias | erro | cancelada
  status: varchar("status", { length: 30 }).notNull().default("processando"),
  parseMethod: varchar("parse_method", { length: 20 }),
  errorMessage: text("error_message"),
  warnings: text("warnings"),
  attempts: integer("attempts").notNull().default(0),
  detectedBank: varchar("detected_bank", { length: 120 }),
  detectedAgency: varchar("detected_agency", { length: 40 }),
  detectedAccount: varchar("detected_account", { length: 60 }),
  periodStart: date("period_start"),
  periodEnd: date("period_end"),
  totalDetected: integer("total_detected").notNull().default(0),
  totalImported: integer("total_imported").notNull().default(0),
  totalIgnored: integer("total_ignored").notNull().default(0),
  totalDuplicates: integer("total_duplicates").notNull().default(0),
  createdBy: integer("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  confirmedBy: integer("confirmed_by"),
  confirmedAt: timestamp("confirmed_at"),
}, (t) => [index("bank_imports_account_idx").on(t.financialAccountId, t.createdAt)]);

export const bankStatementLines = pgTable("bank_statement_lines", {
  id: serial("id").primaryKey(),
  importId: integer("import_id").notNull(),
  lineNumber: integer("line_number").notNull(),
  date: date("date").notNull(),
  description: text("description").notNull(),
  originalDescription: text("original_description").notNull(),
  type: varchar("type", { length: 20 }).notNull(), // entrada | saida
  operation: varchar("operation", { length: 40 }).notNull(),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  balance: numeric("balance", { precision: 14, scale: 2 }),
  counterpart: varchar("counterpart", { length: 180 }),
  bankTransactionId: varchar("bank_transaction_id", { length: 120 }),
  dedupKey: varchar("dedup_key", { length: 100 }).notNull(),
  suggestedChartAccountId: integer("suggested_chart_account_id"),
  chartAccountId: integer("chart_account_id"),
  // pendente | importada | ignorada | duplicada
  status: varchar("status", { length: 20 }).notNull().default("pendente"),
  duplicateReason: text("duplicate_reason"),
  duplicateOfTransactionId: integer("duplicate_of_transaction_id"),
  reviewNote: text("review_note"),
  transactionId: integer("transaction_id"),
  rawText: text("raw_text"),
}, (t) => [
  index("bank_lines_import_idx").on(t.importId),
  index("bank_lines_dedup_idx").on(t.dedupKey),
  check("bank_lines_amount_ck", sql`${t.amount} > 0`),
  check("bank_lines_type_ck", sql`${t.type} in ('entrada', 'saida')`),
]);
