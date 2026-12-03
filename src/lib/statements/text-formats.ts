import { classify, extractCounterpart } from "./classify.ts";
import { parseAmount, parseDate } from "./normalize.ts";
import type { ParsedLine, ParsedStatement } from "./types.ts";
import type { Cell } from "./parse-table.ts";

/** Decodifica texto: UTF-8 estrito; se inválido, Windows-1252 (padrão de muitos bancos). */
export function decodeText(buf: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    text = new TextDecoder("windows-1252").decode(buf);
  }
  return text.replace(/^\uFEFF/, "");
}

/** Conteúdo textual "real": sem bytes nulos e com baixa proporção de caracteres de controle. */
export function looksLikeText(buf: Uint8Array): boolean {
  const n = Math.min(buf.length, 64 * 1024);
  if (n === 0) return false;
  let control = 0;
  for (let i = 0; i < n; i++) {
    const b = buf[i];
    if (b === 0) return false;
    if (b < 9 || (b > 13 && b < 32)) control++;
  }
  return control / n < 0.01;
}

export function isOFX(text: string): boolean {
  return /OFXHEADER|<OFX>/i.test(text.slice(0, 4000));
}

/** Detecta o delimitador predominante (fora de aspas) nas primeiras linhas. */
export function detectDelimiter(text: string): string | null {
  const sample = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 40);
  if (sample.length < 2) return null;
  let best: { d: string; score: number } | null = null;
  for (const d of [";", ",", "\t", "|"]) {
    const counts = sample.map((l) => {
      let c = 0;
      let q = false;
      for (const ch of l) {
        if (ch === '"') q = !q;
        else if (ch === d && !q) c++;
      }
      return c;
    });
    const withDelim = counts.filter((c) => c >= 2);
    if (withDelim.length < sample.length * 0.5) continue;
    // moda das contagens
    const freq = new Map<number, number>();
    for (const c of withDelim) freq.set(c, (freq.get(c) ?? 0) + 1);
    const score = Math.max(...freq.values());
    if (!best || score > best.score) best = { d, score };
  }
  return best?.d ?? null;
}

/** Parser CSV (RFC 4180) com suporte a aspas, aspas escapadas e quebras de linha em campos. */
export function parseCSV(text: string, delimiter: string, maxRows = 50000): Cell[][] {
  const rows: Cell[][] = [];
  let row: string[] = [];
  let field = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else q = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field.trim() === "") {
      q = true;
      field = "";
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field.trim());
      rows.push(row);
      if (rows.length >= maxRows) return rows;
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field.trim());
    rows.push(row);
  }
  // Neutraliza fórmulas (CSV injection) — o conteúdo nunca é avaliado, apenas lido como texto.
  return rows.map((r) => r.map((c) => (typeof c === "string" && /^[=@]/.test(c) ? `'${c}` : c)));
}

function ofxTag(block: string, tag: string): string | null {
  const m = block.match(new RegExp(`<${tag}>([^<\\r\\n]*)`, "i"));
  return m ? m[1].trim() : null;
}

/** Interpreta OFX (SGML 1.x ou XML 2.x). */
export function parseOFX(text: string): ParsedStatement {
  const lines: ParsedLine[] = [];
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  blocks.forEach((b, i) => {
    const block = b.split(/<\/STMTTRN>/i)[0];
    const date = parseDate(ofxTag(block, "DTPOSTED") ?? "");
    const amt = parseAmount(ofxTag(block, "TRNAMT") ?? "");
    if (!date || !amt || amt.value <= 0) return;
    const name = ofxTag(block, "NAME");
    const memo = ofxTag(block, "MEMO");
    const description = [memo, name].filter(Boolean).filter((v, idx, arr) => arr.indexOf(v) === idx).join(" - ") || ofxTag(block, "TRNTYPE") || "Movimentação";
    const trnType = (ofxTag(block, "TRNTYPE") ?? "").toUpperCase();
    const type = amt.sign === -1 || (amt.sign === 0 && /DEBIT|PAYMENT|FEE|SRVCHG|ATM|CHECK/.test(trnType)) ? "saida" : "entrada";
    const cls = classify(description, type);
    lines.push({
      lineNumber: i + 1,
      date,
      description: description.slice(0, 500),
      type,
      operation: cls.operation ?? (type === "entrada" ? "outros_creditos" : "outros_debitos"),
      amount: amt.value,
      balance: null,
      counterpart: name ?? extractCounterpart(description),
      bankTransactionId: ofxTag(block, "FITID") ?? ofxTag(block, "CHECKNUM"),
      raw: block.replace(/\s+/g, " ").trim().slice(0, 1000),
      reviewNote: null,
    });
  });
  const bankId = ofxTag(text, "BANKID");
  const org = ofxTag(text, "ORG");
  return {
    method: "ofx",
    lines,
    account: {
      bank: org ?? (bankId ? `Banco ${bankId}` : null),
      agency: ofxTag(text, "BRANCHID"),
      account: ofxTag(text, "ACCTID"),
    },
    periodStart: parseDate(ofxTag(text, "DTSTART") ?? ""),
    periodEnd: parseDate(ofxTag(text, "DTEND") ?? ""),
    warnings: lines.length ? [] : ["Nenhuma transação <STMTTRN> encontrada no OFX."],
  };
}

/** Assinaturas binárias ("magic bytes") para validar o conteúdo real do arquivo. */
export function sniffBinary(buf: Uint8Array): "pdf" | "zip" | "ole" | "html" | "exe" | null {
  const head = (n: number) => Array.from(buf.slice(0, n));
  const eq = (sig: number[]) => sig.every((b, i) => buf[i] === b);
  if (eq([0x25, 0x50, 0x44, 0x46, 0x2d])) return "pdf"; // %PDF-
  if (eq([0x50, 0x4b, 0x03, 0x04])) return "zip"; // XLSX (OOXML)
  if (eq([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return "ole"; // XLS (BIFF/CFB)
  if (eq([0x4d, 0x5a]) || eq([0x7f, 0x45, 0x4c, 0x46])) return "exe"; // MZ / ELF
  const start = new TextDecoder("latin1").decode(new Uint8Array(head(512))).replace(/^\uFEFF/, "").trimStart().toLowerCase();
  if (start.startsWith("<html") || start.startsWith("<!doctype html") || start.startsWith("<table") || (start.startsWith("<?xml") && start.includes("urn:schemas-microsoft-com:office:spreadsheet"))) return "html";
  return null;
}
