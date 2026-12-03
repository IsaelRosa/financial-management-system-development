/** Utilitários puros de normalização de texto, valores e datas de extratos. */

export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** Maiúsculas, sem acentos e com espaços normalizados. */
export function normalizeText(s: string): string {
  return stripAccents(String(s ?? ""))
    .toUpperCase()
    .replace(/[\u00a0\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Descrição normalizada para comparação/deduplicação (sem pontuação, sem horários). */
export function normalizeDescription(s: string): string {
  return normalizeText(s)
    .replace(/\b\d{2}:\d{2}(:\d{2})?\b/g, " ")
    .replace(/[^A-Z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Chave "aprendível" de uma descrição: sem dígitos, primeiras 4 palavras. */
export function descriptionKey(s: string): string {
  return normalizeDescription(s)
    .replace(/\d+/g, " ")
    .split(" ")
    .filter((w) => w.length > 1)
    .slice(0, 4)
    .join(" ");
}

export function round2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

export type ParsedAmount = { value: number; sign: 1 | -1 | 0 };

/**
 * Converte valores monetários em formato brasileiro ou internacional.
 * sign: -1 quando há indicação explícita de débito (-, parênteses, D), 1 para crédito explícito (+, C), 0 se ausente.
 */
export function parseAmount(input: unknown): ParsedAmount | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return null;
    return { value: round2(Math.abs(input)), sign: input < 0 ? -1 : input > 0 ? 1 : 0 };
  }
  let s = String(input).trim();
  if (!s) return null;
  let sign: 1 | -1 | 0 = 0;
  s = s.replace(/[\u2212\u2013\u2014]/g, "-");
  const suffix = s.match(/\s*([CD])\s*$/i);
  if (suffix) {
    sign = suffix[1].toUpperCase() === "D" ? -1 : 1;
    s = s.slice(0, suffix.index).trim();
  }
  if (/^\(.*\)$/.test(s)) {
    sign = -1;
    s = s.slice(1, -1).trim();
  }
  if (s.endsWith("-")) {
    sign = -1;
    s = s.slice(0, -1).trim();
  }
  s = s.replace(/R\$/gi, "").replace(/\s+/g, "");
  if (s.startsWith("-")) {
    sign = -1;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    sign = 1;
    s = s.slice(1);
  }
  // Após remover símbolos, sobra apenas número
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  let normalized: string;
  if (lastComma >= 0 && lastDot >= 0) {
    normalized = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    const decimals = s.length - lastComma - 1;
    normalized = decimals <= 2 && (s.match(/,/g) ?? []).length === 1 ? s.replace(",", ".") : s.replace(/,/g, "");
  } else if (lastDot >= 0) {
    const decimals = s.length - lastDot - 1;
    const dots = (s.match(/\./g) ?? []).length;
    normalized = dots === 1 && decimals !== 3 ? s : s.replace(/\./g, "");
  } else normalized = s;
  const v = Number(normalized);
  if (!Number.isFinite(v)) return null;
  return { value: round2(Math.abs(v)), sign };
}

const MONTHS: Record<string, number> = {
  JAN: 1, FEV: 2, FEB: 2, MAR: 3, ABR: 4, APR: 4, MAI: 5, MAY: 5, JUN: 6, JUL: 7,
  AGO: 8, AUG: 8, SET: 9, SEP: 9, OUT: 10, OCT: 10, NOV: 11, DEZ: 12, DEC: 12,
};

export function isoDate(y: number, m: number, d: number): string | null {
  if (y < 100) y += y >= 70 ? 1900 : 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Converte número serial do Excel em data ISO. */
export function excelSerialToISO(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 20000 || serial > 80000) return null;
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(ms);
  return isoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/**
 * Interpreta datas: dd/mm/aaaa, dd/mm/aa, dd-mm-aaaa, dd.mm.aaaa, aaaa-mm-dd, dd/mm (ano inferido),
 * "dd MMM aaaa", "dd/MMM/aaaa", objetos Date e seriais do Excel.
 */
export function parseDate(input: unknown, fallbackYear?: number): string | null {
  if (input === null || input === undefined || input === "") return null;
  if (input instanceof Date) {
    if (isNaN(input.getTime())) return null;
    // SheetJS gera datas em horário local; usar componentes locais evita deslocamento de fuso.
    return isoDate(input.getFullYear(), input.getMonth() + 1, input.getDate());
  }
  if (typeof input === "number") return excelSerialToISO(input);
  const s = normalizeText(String(input));
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return isoDate(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{4})(\d{2})(\d{2})(?:\d{0,6})?(?:\.\d+)?(?:\[.*\])?$/); // OFX: AAAAMMDD[HHMMSS]
  if (m) return isoDate(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})\b/);
  if (m) return isoDate(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})[/.\- ]([A-Z]{3})[A-Z]*\.?[/.\- ]?(\d{2,4})?\b/);
  if (m && MONTHS[m[2]]) {
    const y = m[3] ? +m[3] : fallbackYear;
    return y ? isoDate(y, MONTHS[m[2]], +m[1]) : null;
  }
  m = s.match(/^(\d{1,2})[/.\-](\d{1,2})(?![/.\-]?\d)/);
  if (m && fallbackYear) return isoDate(fallbackYear, +m[2], +m[1]);
  return null;
}

/** Mascara CPFs (dado pessoal) mantendo os dígitos centrais, como fazem os bancos. */
export function maskCPF(s: string): string {
  return s
    .replace(/\b(\d{3})\.(\d{3})\.(\d{3})-(\d{2})\b/g, "***.$2.$3-**")
    .replace(/(?<![\d.])(\d{3})(\d{3})(\d{3})(\d{2})(?![\d.])/g, (full, a, b, c) => (/^0+$/.test(full) ? full : `***${b}${c}**`));
}
