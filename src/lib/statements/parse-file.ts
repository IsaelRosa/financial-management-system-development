import path from "node:path";
import { mkdir } from "node:fs/promises";
import { ACCEPTED_EXTENSIONS, type StatementFormat } from "./operations.ts";
import { parseTableStatement, type Cell } from "./parse-table.ts";
import { parseTextStatement } from "./parse-text.ts";
import { decodeText, detectDelimiter, isOFX, looksLikeText, parseCSV, parseOFX, sniffBinary } from "./text-formats.ts";
import type { ParsedStatement } from "./types.ts";

export class StatementFileError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export const MAX_STATEMENT_BYTES = Math.max(1, Number(process.env.STATEMENT_MAX_MB ?? 10)) * 1024 * 1024;
const MAX_OCR_PAGES = Math.max(1, Number(process.env.OCR_MAX_PAGES ?? 15));

function bufferIncludes(buf: Buffer, needle: string, encoding: BufferEncoding = "latin1"): boolean {
  return buf.indexOf(Buffer.from(needle, encoding)) >= 0;
}

/** Valida extensão + conteúdo real. Lança StatementFileError com mensagem amigável. */
export function validateStatementFile(fileName: string, buf: Buffer): StatementFormat {
  const ext = path.extname(fileName).slice(1).toLowerCase();
  if (!(ACCEPTED_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new StatementFileError("Formato não suportado. Envie PDF, XLS, XLSX, CSV, TXT ou OFX.");
  }
  if (buf.length === 0) throw new StatementFileError("O arquivo está vazio.");
  if (buf.length > MAX_STATEMENT_BYTES) throw new StatementFileError(`Arquivo maior que ${Math.round(MAX_STATEMENT_BYTES / 1024 / 1024)} MB.`, 413);
  const kind = sniffBinary(buf);
  if (kind === "exe") throw new StatementFileError("Conteúdo executável não é permitido.");
  const format = ext as StatementFormat;
  switch (format) {
    case "pdf":
      // Conteúdo ativo (JavaScript/Launch) nunca é executado: o PDF é lido apenas como texto/imagem,
      // (o PDF.js atual não usa eval e não executa scripts do documento).
      if (kind !== "pdf") throw new StatementFileError("O conteúdo do arquivo não é um PDF válido.");
      break;
    case "xlsx":
      if (kind !== "zip" || !bufferIncludes(buf, "xl/workbook")) throw new StatementFileError("O conteúdo do arquivo não é uma planilha XLSX válida.");
      if (bufferIncludes(buf, "vbaProject.bin")) throw new StatementFileError("A planilha contém macros (VBA) e foi bloqueada por segurança. Salve-a como .xlsx sem macros ou exporte em CSV.");
      break;
    case "xls":
      if (kind === "ole") {
        if (bufferIncludes(buf, "_VBA_PROJECT", "utf16le") || bufferIncludes(buf, "_VBA_PROJECT")) {
          throw new StatementFileError("A planilha contém macros (VBA) e foi bloqueada por segurança. Exporte-a sem macros ou em CSV.");
        }
      } else if (kind !== "html" && !looksLikeText(buf)) {
        throw new StatementFileError("O conteúdo do arquivo não é uma planilha XLS válida.");
      }
      break;
    default:
      if (kind === "pdf" || kind === "zip" || kind === "ole" || !looksLikeText(buf)) {
        throw new StatementFileError(`O conteúdo do arquivo não corresponde a um arquivo .${format} de texto.`);
      }
  }
  return format;
}

/* ------------------------------------------------------------------ */

type TextItem = { str: string; x: number; y: number; width: number; fontSize: number };

/** Reconstrói linhas de texto a partir das posições dos itens do PDF. */
export function itemsToLines(items: TextItem[]): string[] {
  const groups: { y: number; size: number; items: TextItem[] }[] = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const tol = Math.max(2, (it.fontSize || 10) * 0.45);
    const g = groups.find((gr) => Math.abs(gr.y - it.y) <= tol);
    if (g) g.items.push(it);
    else groups.push({ y: it.y, size: it.fontSize || 10, items: [it] });
  }
  groups.sort((a, b) => b.y - a.y);
  return groups.map((g) => {
    const sorted = g.items.sort((a, b) => a.x - b.x);
    let out = "";
    let end = -Infinity;
    for (const it of sorted) {
      const gap = it.x - end;
      if (out) out += gap > g.size * 1.2 ? "   " : gap > g.size * 0.15 ? " " : "";
      out += it.str;
      end = it.x + (it.width || it.str.length * g.size * 0.5);
    }
    return out;
  });
}

async function pdfText(buf: Buffer): Promise<{ text: string; pages: number; charCount: number }> {
  const { getDocumentProxy, extractTextItems } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  try {
    const { totalPages, items } = await extractTextItems(pdf);
    const pages = items.map((pageItems) => itemsToLines(pageItems).join("\n"));
    const text = pages.join("\n");
    return { text, pages: totalPages, charCount: text.replace(/\s+/g, "").length };
  } finally {
    await pdf.loadingTask.destroy().catch(() => {});
  }
}

async function pdfOcr(buf: Buffer): Promise<{ text: string; pagesProcessed: number; totalPages: number }> {
  const { getDocumentProxy, renderPageAsImage } = await import("unpdf");
  const Tesseract = await import("tesseract.js");
  const cachePath = path.join(process.env.STORAGE_DIR ?? path.join(process.cwd(), "storage"), "ocr-cache");
  await mkdir(cachePath, { recursive: true });
  const worker = await Tesseract.createWorker("por", 1, {
    cachePath,
    ...(process.env.OCR_LANG_PATH ? { langPath: process.env.OCR_LANG_PATH } : {}),
  });
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  try {
    const total = pdf.numPages;
    const n = Math.min(total, MAX_OCR_PAGES);
    const texts: string[] = [];
    for (let p = 1; p <= n; p++) {
      const png = await renderPageAsImage(pdf, p, { canvasImport: () => import("@napi-rs/canvas"), scale: 2.5 });
      const { data } = await worker.recognize(Buffer.from(png));
      texts.push(data.text);
    }
    return { text: texts.join("\n"), pagesProcessed: n, totalPages: total };
  } finally {
    await pdf.loadingTask.destroy().catch(() => {});
    await worker.terminate().catch(() => {});
  }
}

async function parseSpreadsheet(buf: Buffer): Promise<ParsedStatement> {
  const XLSX = await import("xlsx");
  let wb: import("xlsx").WorkBook;
  try {
    // Somente leitura de valores: sem fórmulas, sem HTML, sem VBA. Nada é executado.
    wb = XLSX.read(buf, { type: "buffer", cellDates: true, cellFormula: false, cellHTML: false, cellStyles: false, bookVBA: false, sheetRows: 50000 });
  } catch {
    throw new StatementFileError("Não foi possível ler a planilha. O arquivo pode estar corrompido ou protegido por senha.");
  }
  let best: ParsedStatement | null = null;
  for (const name of wb.SheetNames.slice(0, 20)) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: null, blankrows: false });
    const parsed = parseTableStatement(rows, "planilha");
    if (!best || parsed.lines.length > best.lines.length) best = parsed;
  }
  if (!best) throw new StatementFileError("A planilha não contém abas legíveis.");
  return best;
}

function parseDelimitedOrText(text: string, method: ParsedStatement["method"]): ParsedStatement {
  if (isOFX(text)) return parseOFX(text);
  const delimiter = detectDelimiter(text);
  if (delimiter) {
    const parsed = parseTableStatement(parseCSV(text, delimiter), method === "texto" ? "csv" : method);
    if (parsed.lines.length > 0) return parsed;
  }
  return parseTextStatement(text, "texto");
}

/**
 * Lê o arquivo do extrato e devolve as movimentações identificadas.
 * PDFs sem camada de texto (digitalizados) passam por OCR automaticamente.
 */
export async function parseStatementFile(buf: Buffer, format: StatementFormat, opts: { forceOcr?: boolean } = {}): Promise<ParsedStatement> {
  if (format === "pdf") {
    let extracted: Awaited<ReturnType<typeof pdfText>>;
    try {
      extracted = await pdfText(buf);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (/password/i.test(msg)) throw new StatementFileError("O PDF está protegido por senha. Remova a senha e envie novamente.");
      throw new StatementFileError("Não foi possível ler o PDF (arquivo corrompido ou inválido).");
    }
    const scanned = extracted.charCount < 40 * Math.max(1, extracted.pages);
    if (!scanned && !opts.forceOcr) {
      const parsed = parseTextStatement(extracted.text, "pdf_texto");
      if (parsed.lines.length > 0) return parsed;
      if (extracted.charCount > 200) return parsed; // tem texto, mas sem movimentações reconhecíveis
    }
    let ocr: Awaited<ReturnType<typeof pdfOcr>>;
    try {
      ocr = await pdfOcr(buf);
    } catch (e) {
      console.error("OCR error", e);
      throw new StatementFileError("O PDF parece ser digitalizado e o OCR falhou. Tente novamente mais tarde ou envie o extrato em CSV/XLSX/OFX.", 422);
    }
    const parsed = parseTextStatement(ocr.text, "pdf_ocr");
    parsed.warnings.unshift("PDF digitalizado: texto obtido por OCR. Confira valores e datas com atenção.");
    if (ocr.totalPages > ocr.pagesProcessed) parsed.warnings.push(`OCR limitado às primeiras ${ocr.pagesProcessed} de ${ocr.totalPages} páginas.`);
    return parsed;
  }
  if (format === "xlsx") return parseSpreadsheet(buf);
  if (format === "xls") {
    const kind = sniffBinary(buf);
    if (kind === "ole" || kind === "html") return parseSpreadsheet(buf);
    return parseDelimitedOrText(decodeText(buf), "planilha");
  }
  const text = decodeText(buf);
  if (format === "csv") {
    const delimiter = detectDelimiter(text) ?? ";";
    return parseTableStatement(parseCSV(text, delimiter), "csv");
  }
  return parseDelimitedOrText(text, "texto");
}
