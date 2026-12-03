-- 0000_baseline: schema existente do sistema (antes dos modulos de Extratos e Caixa Diario).
-- Idempotente: em bancos ja criados via drizzle-kit push, nao altera nada.

CREATE TABLE IF NOT EXISTS "audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer,
	"action" varchar(60) NOT NULL,
	"table_name" varchar(60),
	"record_id" integer,
	"old_data" text,
	"new_data" text,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "budgets" (
	"id" serial PRIMARY KEY NOT NULL,
	"year" integer NOT NULL,
	"entity_id" integer,
	"chart_account_id" integer NOT NULL,
	"month" integer NOT NULL,
	"budgeted_amount" numeric(14, 2) NOT NULL,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cash_closings" (
	"id" serial PRIMARY KEY NOT NULL,
	"date" date NOT NULL,
	"financial_account_id" integer NOT NULL,
	"system_balance" numeric(14, 2) NOT NULL,
	"counted_value" numeric(14, 2) NOT NULL,
	"difference" numeric(14, 2) NOT NULL,
	"justification" text,
	"responsible" varchar(150),
	"created_by" integer,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "chart_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"group_id" integer,
	"type" varchar(20) NOT NULL,
	"code" varchar(20),
	"name" varchar(180) NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "chart_groups" (
	"id" serial PRIMARY KEY NOT NULL,
	"type" varchar(20) NOT NULL,
	"code" varchar(20),
	"name" varchar(150) NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "contacts" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(180) NOT NULL,
	"kind" varchar(40) DEFAULT 'fornecedor' NOT NULL,
	"document" varchar(40),
	"phone" varchar(40),
	"email" varchar(120),
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "entities" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(180) NOT NULL,
	"short_name" varchar(60),
	"cnpj" varchar(30),
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "financial_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_id" integer,
	"name" varchar(150) NOT NULL,
	"bank" varchar(120),
	"agency" varchar(30),
	"account_number" varchar(60),
	"type" varchar(30) DEFAULT 'corrente' NOT NULL,
	"initial_balance" numeric(14, 2) DEFAULT '0' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "payables" (
	"id" serial PRIMARY KEY NOT NULL,
	"contact_id" integer,
	"entity_id" integer,
	"description" text NOT NULL,
	"chart_account_id" integer,
	"wallet_id" integer,
	"financial_account_id" integer,
	"amount" numeric(14, 2) NOT NULL,
	"paid_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"due_date" date NOT NULL,
	"payment_date" date,
	"status" varchar(20) DEFAULT 'pendente' NOT NULL,
	"installments_total" integer DEFAULT 1 NOT NULL,
	"installment_number" integer DEFAULT 1 NOT NULL,
	"parent_id" integer,
	"notes" text,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "payment_methods" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "receivables" (
	"id" serial PRIMARY KEY NOT NULL,
	"contact_id" integer,
	"entity_id" integer,
	"description" text NOT NULL,
	"chart_account_id" integer,
	"wallet_id" integer,
	"financial_account_id" integer,
	"payment_method_id" integer,
	"amount" numeric(14, 2) NOT NULL,
	"received_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"due_date" date NOT NULL,
	"receipt_date" date,
	"status" varchar(20) DEFAULT 'pendente' NOT NULL,
	"installments_total" integer DEFAULT 1 NOT NULL,
	"installment_number" integer DEFAULT 1 NOT NULL,
	"parent_id" integer,
	"notes" text,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "system_settings" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" varchar(80) NOT NULL,
	"value" text,
	CONSTRAINT "system_settings_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "transaction_splits" (
	"id" serial PRIMARY KEY NOT NULL,
	"transaction_id" integer NOT NULL,
	"wallet_id" integer NOT NULL,
	"amount" numeric(14, 2) NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "transactions" (
	"id" serial PRIMARY KEY NOT NULL,
	"date" date NOT NULL,
	"type" varchar(20) NOT NULL,
	"entity_id" integer,
	"group_id" integer,
	"chart_account_id" integer,
	"description" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"payment_method_id" integer,
	"financial_account_id" integer NOT NULL,
	"wallet_id" integer,
	"contact_id" integer,
	"document_number" varchar(80),
	"attachment_url" text,
	"notes" text,
	"status" varchar(20) DEFAULT 'ativo' NOT NULL,
	"created_by" integer,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "transfers" (
	"id" serial PRIMARY KEY NOT NULL,
	"date" date NOT NULL,
	"from_account_id" integer NOT NULL,
	"to_account_id" integer NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"description" text,
	"entity_id" integer,
	"created_by" integer,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(150) NOT NULL,
	"username" varchar(80) NOT NULL,
	"password_hash" text NOT NULL,
	"role" varchar(30) DEFAULT 'financeiro' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "users_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "wallets" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_id" integer,
	"name" varchar(150) NOT NULL,
	"description" text,
	"color" varchar(20) DEFAULT '#0ea5e9' NOT NULL,
	"initial_balance" numeric(14, 2) DEFAULT '0' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now()
);
