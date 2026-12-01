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
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 150 }).notNull(),
  username: varchar("username", { length: 80 }).notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: varchar("role", { length: 30 }).notNull().default("financeiro"),
  active: boolean("active").notNull().default(true),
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
});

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
  createdAt: timestamp("created_at").defaultNow(),
});

export const systemSettings = pgTable("system_settings", {
  id: serial("id").primaryKey(),
  key: varchar("key", { length: 80 }).notNull().unique(),
  value: text("value"),
});
