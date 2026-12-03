/** Data "de negócio" no fuso da instituição (independe do fuso do servidor). */
export const APP_TIMEZONE = process.env.APP_TIMEZONE || "America/Sao_Paulo";

export function businessToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Diferença (minutos) entre o fuso da instituição e UTC num instante. Ex.: -180 para Brasília. */
function tzOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: APP_TIMEZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return (Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - at.getTime()) / 60000;
}

/** Início do dia (00:00 no fuso da instituição) como instante UTC — para filtrar colunas timestamp. */
export function startOfBusinessDay(iso: string): Date {
  const guess = new Date(`${iso}T00:00:00Z`);
  return new Date(guess.getTime() - tzOffsetMinutes(guess) * 60000);
}

/** Fim do dia (23:59:59.999 no fuso da instituição) como instante UTC. */
export function endOfBusinessDay(iso: string): Date {
  const next = new Date(`${iso}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return new Date(startOfBusinessDay(next.toISOString().slice(0, 10)).getTime() - 1);
}

export function isISODate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T12:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Valor monetário estrito: número finito, > 0 (ou >= 0), no máximo 2 casas e limite superior. */
export function parseMoney(v: unknown, opts: { allowZero?: boolean; max?: number } = {}): number | null {
  const x = typeof v === "string" ? Number(v.replace(",", ".")) : typeof v === "number" ? v : NaN;
  if (!Number.isFinite(x)) return null;
  if (opts.allowZero ? x < 0 : x <= 0) return null;
  if (x > (opts.max ?? 100_000_000)) return null;
  if (Math.abs(Math.round(x * 100) - x * 100) > 1e-6) return null;
  return Math.round(x * 100) / 100;
}

/** Erros do Postgres disparados pelos triggers/índices de integridade → mensagens amigáveis. */
export function dbErrorMessage(e: unknown): { status: number; message: string } | null {
  const err = e as { code?: string; message?: string; constraint?: string; cause?: { code?: string; message?: string; constraint?: string } };
  const code = err?.code ?? err?.cause?.code;
  const msg = err?.message ?? "";
  const causeMsg = err?.cause?.message ?? "";
  const constraint = err?.constraint ?? err?.cause?.constraint ?? "";
  const full = `${msg} ${causeMsg}`;
  if (code === "23505") {
    if (constraint === "cash_sessions_one_open_uq") return { status: 409, message: "Já existe um caixa aberto para esta conta. Feche-o antes de abrir outro." };
    if (constraint === "cash_sessions_account_date_uq") return { status: 409, message: "Já existe uma sessão de caixa para esta conta nesta data." };
    if (constraint === "transactions_dedup_key_uq") return { status: 409, message: "Movimentação duplicada detectada durante a gravação." };
    return { status: 409, message: "Registro duplicado." };
  }
  if (code === "P0001") {
    const m = full.match(/(CASH_[A-Z_]+|APPEND_ONLY): ([^\n]+)/);
    return { status: 409, message: m ? m[2].trim() : "Operação bloqueada pelas regras de integridade." };
  }
  return null;
}
