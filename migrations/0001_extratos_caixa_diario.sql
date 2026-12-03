-- 0001_extratos_caixa_diario
-- Módulos: Importação de Extratos Bancários, Caixa Diário, RBAC (perfil secretaria) e auditoria.
-- Idempotente: pode ser reexecutada sem efeitos colaterais. Não remove nem altera dados existentes.

-- ---------------------------------------------------------------------------
-- 1) Colunas novas em tabelas existentes
-- ---------------------------------------------------------------------------
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "cash_out_allowed" boolean DEFAULT false NOT NULL;

ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "origin" varchar(30) DEFAULT 'manual' NOT NULL;
ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "origin_ref_id" integer;
ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "external_id" varchar(120);
ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "dedup_key" varchar(100);

ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "justification" text;

CREATE UNIQUE INDEX IF NOT EXISTS "transactions_dedup_key_uq" ON "transactions" USING btree ("dedup_key") WHERE "transactions"."dedup_key" is not null;
CREATE INDEX IF NOT EXISTS "transactions_account_date_idx" ON "transactions" USING btree ("financial_account_id","date");
CREATE INDEX IF NOT EXISTS "transactions_origin_idx" ON "transactions" USING btree ("origin","origin_ref_id");

-- ---------------------------------------------------------------------------
-- 2) Caixa Diário
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "cash_sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"financial_account_id" integer NOT NULL,
	"business_date" date NOT NULL,
	"status" varchar(20) DEFAULT 'aberto' NOT NULL,
	"opening_balance" numeric(14, 2) NOT NULL,
	"system_balance_at_opening" numeric(14, 2),
	"opening_notes" text,
	"opened_by" integer NOT NULL,
	"opened_at" timestamp DEFAULT now() NOT NULL,
	"total_in" numeric(14, 2),
	"total_out" numeric(14, 2),
	"cash_in" numeric(14, 2),
	"cash_out" numeric(14, 2),
	"expected_balance" numeric(14, 2),
	"counted_value" numeric(14, 2),
	"difference" numeric(14, 2),
	"movement_count" integer,
	"closing_notes" text,
	"difference_justification" text,
	"closed_by" integer,
	"closed_at" timestamp,
	"cash_closing_id" integer,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "cash_sessions_status_ck" CHECK ("cash_sessions"."status" in ('aberto', 'fechado')),
	CONSTRAINT "cash_sessions_opening_ck" CHECK ("cash_sessions"."opening_balance" >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "cash_sessions_account_date_uq" ON "cash_sessions" USING btree ("financial_account_id","business_date");
CREATE UNIQUE INDEX IF NOT EXISTS "cash_sessions_one_open_uq" ON "cash_sessions" USING btree ("financial_account_id") WHERE "cash_sessions"."status" = 'aberto';
CREATE INDEX IF NOT EXISTS "cash_sessions_status_idx" ON "cash_sessions" USING btree ("status");

CREATE TABLE IF NOT EXISTS "cash_movements" (
	"id" serial PRIMARY KEY NOT NULL,
	"session_id" integer NOT NULL,
	"kind" varchar(20) DEFAULT 'lancamento' NOT NULL,
	"type" varchar(20) NOT NULL,
	"operation" varchar(40) NOT NULL,
	"description" text NOT NULL,
	"chart_account_id" integer,
	"amount" numeric(14, 2) NOT NULL,
	"payment_method_id" integer,
	"is_cash" boolean DEFAULT true NOT NULL,
	"financial_account_id" integer NOT NULL,
	"contact_id" integer,
	"notes" text,
	"created_by" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"transaction_id" integer,
	"adjusts_movement_id" integer,
	"after_closing" boolean DEFAULT false NOT NULL,
	"justification" text,
	CONSTRAINT "cash_movements_amount_ck" CHECK ("cash_movements"."amount" > 0),
	CONSTRAINT "cash_movements_type_ck" CHECK ("cash_movements"."type" in ('entrada', 'saida')),
	CONSTRAINT "cash_movements_kind_ck" CHECK ("cash_movements"."kind" in ('lancamento', 'ajuste'))
);
CREATE INDEX IF NOT EXISTS "cash_movements_session_idx" ON "cash_movements" USING btree ("session_id");
CREATE INDEX IF NOT EXISTS "cash_movements_user_idx" ON "cash_movements" USING btree ("created_by");

CREATE TABLE IF NOT EXISTS "cash_movement_attachments" (
	"id" serial PRIMARY KEY NOT NULL,
	"movement_id" integer NOT NULL,
	"file_name" varchar(255) NOT NULL,
	"stored_path" text NOT NULL,
	"mime_type" varchar(80) NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"uploaded_by" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "cash_mov_att_movement_idx" ON "cash_movement_attachments" USING btree ("movement_id");

-- ---------------------------------------------------------------------------
-- 3) Importação de extratos
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "bank_statement_imports" (
	"id" serial PRIMARY KEY NOT NULL,
	"financial_account_id" integer NOT NULL,
	"entity_id" integer,
	"file_name" varchar(255) NOT NULL,
	"stored_path" text NOT NULL,
	"file_format" varchar(10) NOT NULL,
	"file_size" integer NOT NULL,
	"file_hash" varchar(64) NOT NULL,
	"status" varchar(30) DEFAULT 'processando' NOT NULL,
	"parse_method" varchar(20),
	"error_message" text,
	"warnings" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"detected_bank" varchar(120),
	"detected_agency" varchar(40),
	"detected_account" varchar(60),
	"period_start" date,
	"period_end" date,
	"total_detected" integer DEFAULT 0 NOT NULL,
	"total_imported" integer DEFAULT 0 NOT NULL,
	"total_ignored" integer DEFAULT 0 NOT NULL,
	"total_duplicates" integer DEFAULT 0 NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"confirmed_by" integer,
	"confirmed_at" timestamp
);
CREATE INDEX IF NOT EXISTS "bank_imports_account_idx" ON "bank_statement_imports" USING btree ("financial_account_id","created_at");

CREATE TABLE IF NOT EXISTS "bank_statement_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"import_id" integer NOT NULL,
	"line_number" integer NOT NULL,
	"date" date NOT NULL,
	"description" text NOT NULL,
	"original_description" text NOT NULL,
	"type" varchar(20) NOT NULL,
	"operation" varchar(40) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"balance" numeric(14, 2),
	"counterpart" varchar(180),
	"bank_transaction_id" varchar(120),
	"dedup_key" varchar(100) NOT NULL,
	"suggested_chart_account_id" integer,
	"chart_account_id" integer,
	"status" varchar(20) DEFAULT 'pendente' NOT NULL,
	"duplicate_reason" text,
	"duplicate_of_transaction_id" integer,
	"review_note" text,
	"transaction_id" integer,
	"raw_text" text,
	CONSTRAINT "bank_lines_amount_ck" CHECK ("bank_statement_lines"."amount" > 0),
	CONSTRAINT "bank_lines_type_ck" CHECK ("bank_statement_lines"."type" in ('entrada', 'saida'))
);
CREATE INDEX IF NOT EXISTS "bank_lines_import_idx" ON "bank_statement_lines" USING btree ("import_id");
CREATE INDEX IF NOT EXISTS "bank_lines_dedup_idx" ON "bank_statement_lines" USING btree ("dedup_key");

-- ---------------------------------------------------------------------------
-- 4) Regras de integridade no banco (defesa em profundidade, além do backend)
-- ---------------------------------------------------------------------------

-- 4.1 Movimentações de caixa: somente inserção; bloqueia lançamentos em caixa fechado.
CREATE OR REPLACE FUNCTION cash_movements_guard() RETURNS trigger AS $$
DECLARE
  s_status varchar(20);
BEGIN
  IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'CASH_MOVEMENT_IMMUTABLE: movimentações de caixa não podem ser alteradas ou excluídas; registre um ajuste.'
      USING ERRCODE = 'P0001';
  END IF;
  SELECT status INTO s_status FROM cash_sessions WHERE id = NEW.session_id;
  IF s_status IS NULL THEN
    RAISE EXCEPTION 'CASH_SESSION_NOT_FOUND: sessão de caixa % inexistente.', NEW.session_id USING ERRCODE = 'P0001';
  END IF;
  IF s_status = 'fechado' AND NOT (NEW.kind = 'ajuste' AND NEW.after_closing) THEN
    RAISE EXCEPTION 'CASH_SESSION_CLOSED: caixa fechado não aceita novos lançamentos.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS cash_movements_guard_trg ON cash_movements;
CREATE TRIGGER cash_movements_guard_trg
  BEFORE INSERT OR UPDATE OR DELETE ON cash_movements
  FOR EACH ROW EXECUTE FUNCTION cash_movements_guard();

-- 4.2 Sessões de caixa: fechamento é imutável e sessões não podem ser excluídas.
CREATE OR REPLACE FUNCTION cash_sessions_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'CASH_SESSION_IMMUTABLE: sessões de caixa não podem ser excluídas.' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.status = 'fechado' THEN
    RAISE EXCEPTION 'CASH_SESSION_CLOSED: caixa fechado é imutável.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS cash_sessions_guard_trg ON cash_sessions;
CREATE TRIGGER cash_sessions_guard_trg
  BEFORE UPDATE OR DELETE ON cash_sessions
  FOR EACH ROW EXECUTE FUNCTION cash_sessions_guard();

-- 4.3 Comprovantes e trilha de auditoria: somente inserção.
CREATE OR REPLACE FUNCTION append_only_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'APPEND_ONLY: registros de % não podem ser alterados ou excluídos.', TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS cash_movement_attachments_guard_trg ON cash_movement_attachments;
CREATE TRIGGER cash_movement_attachments_guard_trg
  BEFORE UPDATE OR DELETE ON cash_movement_attachments
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();

DROP TRIGGER IF EXISTS audit_logs_guard_trg ON audit_logs;
CREATE TRIGGER audit_logs_guard_trg
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();

-- 4.4 Lançamentos financeiros gerados pelo caixa diário não podem ser editados/excluídos
--     pela tela genérica de lançamentos (correções = ajuste no caixa).
CREATE OR REPLACE FUNCTION transactions_cash_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'CASH_TRANSACTION_IMMUTABLE: lançamento gerado pelo Caixa Diário; use um ajuste no caixa.' USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS transactions_cash_guard_trg ON transactions;
CREATE TRIGGER transactions_cash_guard_trg
  BEFORE UPDATE OR DELETE ON transactions
  FOR EACH ROW WHEN (OLD.origin = 'caixa_diario')
  EXECUTE FUNCTION transactions_cash_guard();
