import { classify, extractBankTxId, extractCounterpart, isBalanceOrTotalLine } from "./classify.ts";
import { normalizeText, parseAmount, parseDate, round2 } from "./normalize.ts";
import type { AccountInfo, ParsedLine, ParsedStatement } from "./types.ts";
import type { TxType } from "./operations.ts";

const BANKS: [RegExp, string][] = [
  [/BANCO DO BRASIL|\bBB\b/, "Banco do Brasil"],
  [/CAIXA ECONOMICA|\bCEF\b/, "Caixa Econômica Federal"],
  [/ITAU/, "Itaú"],
  [/BRADESCO/, "Bradesco"],
  [/SANTANDER/, "Santander"],
  [/NU ?PAGAMENTOS|NUBANK/, "Nubank"],
  [/BANCO INTER\b|\bINTER\b.*BANCO/, "Banco Inter"],
  [/SICOOB/, "Sicoob"],
  [/SICREDI/, "Sicredi"],
  [/\bC6\b/, "C6 Bank"],
  [/BTG/, "BTG Pactual"],
  [/BANRISUL/, "Banrisul"],
  [/MERCADO ?PAGO/, "Mercado Pago"],
  [/PAGSEGURO|PAGBANK/, "PagBank"],
  [/CORA\b/, "Cora"],
];

/** Detecta banco, agência e conta a partir do texto do documento. */
export function detectAccount(fullText: string): AccountInfo {
  const t = normalizeText(fullText.slice(0, 20000));
  const bank = BANKS.find(([re]) => re.test(t))?.[1] ?? null;
  const agency = t.match(/\bAG(?:ENCIA|\.)?\s*(?:N[O°º.]?\s*)?[:\-]?\s*(\d{3,5}(?:-[\dX])?)\b/)?.[1] ?? null;
  const account =
    t.match(/\bCONTA(?: CORRENTE| POUPANCA)?\s*(?:N[O°º.]?\s*)?[:\-]?\s*(\d[\d.]{2,15}-?[\dX]?)\b/)?.[1] ??
    t.match(/\bC\/?C\.?\s*[:\-]?\s*(\d[\d.]{2,15}-[\dX])\b/)?.[1] ??
    null;
  return { bank, agency, account };
}

/** Período do extrato: "Período: 01/01/2025 a 31/01/2025" ou similar. */
export function detectPeriod(fullText: string): { start: string | null; end: string | null } {
  const t = normalizeText(fullText.slice(0, 20000));
  const m = t.match(/(\d{2}\/\d{2}\/\d{2,4})\s*(?:A|ATE|-|À)\s*(\d{2}\/\d{2}\/\d{2,4})/);
  if (m) return { start: parseDate(m[1]), end: parseDate(m[2]) };
  return { start: null, end: null };
}

// Valor monetário brasileiro com sinal/indicador opcional. Exige centavos com vírgula.
const MONEY_RE = /(?<![\w,.])([+\-\u2212]\s*)?(R\$\s*)?([+\-\u2212]\s*)?(\(?\d{1,3}(?:\.\d{3})*,\d{2}\)?|\(?\d+,\d{2}\)?)(\s?-)?(?:\s?([CD])(?=\s|$|\*))?(?![\d])/g;
const DATE_START_RE = /^\s*(\d{1,2}[/.\-]\d{1,2}(?:[/.\-]\d{2,4})?|\d{4}-\d{2}-\d{2}|\d{1,2}[/ \-](?:JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)[A-Z]*\.?(?:[/ \-]\d{2,4})?)\b/i;
const NOISE_RE = /(PAGINA|PAG\.\s*\d|EXTRATO (DE|DA|DO)|AGENCIA|OUVIDORIA|SAC\b|CENTRAL DE ATENDIMENTO|DEFICIENTE|WWW\.|HTTP|EMITIDO EM|DATA\s+(HISTORICO|DESCRICAO|LANCAMENTO)|LANCAMENTOS?\s*$|CNPJ\b.*BANCO|VALOR\s+SALDO|^\s*DATA\b)/;

type Money = { value: number; sign: 1 | -1 | 0; index: number; length: number };

function findMoney(line: string): Money[] {
  const out: Money[] = [];
  MONEY_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MONEY_RE.exec(line))) {
    const token = `${m[1] ?? ""}${m[3] ?? ""}${m[4]}${m[5] ?? ""}${m[6] ? " " + m[6] : ""}`;
    const p = parseAmount(token);
    if (p) out.push({ value: p.value, sign: p.sign, index: m.index, length: m[0].length });
  }
  return out;
}

function inferYear(fullText: string, periodEnd: string | null): number {
  if (periodEnd) return Number(periodEnd.slice(0, 4));
  const m = fullText.match(/\b\d{2}\/\d{2}\/(20\d{2})\b/);
  return m ? Number(m[1]) : new Date().getFullYear();
}

/**
 * Interpreta extratos em texto livre (PDF, OCR ou TXT sem colunas).
 * Estratégia: cada linha com valor monetário é candidata; a data vem do início da linha
 * ou da última data vista; o sinal vem de indicadores explícitos, do contexto
 * ("Total de entradas/saídas"), da variação do saldo ou, por fim, da descrição.
 */
export function parseTextStatement(text: string, method: ParsedStatement["method"] = "texto"): ParsedStatement {
  const warnings: string[] = [];
  const rawLines = text.split(/\r?\n/);
  const account = detectAccount(text);
  const period = detectPeriod(text);
  const year = inferYear(text, period.end);
  const lines: ParsedLine[] = [];

  let currentDate: string | null = null;
  let ctxType: TxType | null = null;
  let prevBalance: number | null = null;
  let last: ParsedLine | null = null;
  let continuation = 0;

  rawLines.forEach((rawLine, idx) => {
    const line = rawLine.replace(/\s+$/, "");
    if (!line.trim()) return;
    const norm = normalizeText(line);

    let rest = line;
    // Linha recuada e sem valor logo após um lançamento = complemento (ex.: "   02/01 10:15 JOAO").
    const indentedContinuation = !!last && /^\s{2,}/.test(rawLine) && findMoney(line).length === 0;
    const dm = indentedContinuation ? null : line.match(DATE_START_RE);
    let lineDate: string | null = null;
    if (dm) {
      lineDate = parseDate(dm[1], year);
      if (lineDate) {
        rest = line.slice(dm[0].length);
        // Algumas instituições repetem a data (data movimento + data balancete)
        const dm2 = rest.match(DATE_START_RE);
        if (dm2 && parseDate(dm2[1], year)) rest = rest.slice(dm2[0].length);
        currentDate = lineDate;
        last = null;
        ctxType = null;
      }
    }

    // Contexto de sinal (ex.: Nubank agrupa "Total de entradas" / "Total de saídas" por dia)
    const normRest = normalizeText(rest);
    if (/^(TOTAL DE )?ENTRADAS?\b/.test(normRest) || /TOTAL DE ENTRADAS/.test(normRest)) ctxType = "entrada";
    if (/^(TOTAL DE )?SAIDAS?\b/.test(normRest) || /TOTAL DE SAIDAS/.test(normRest)) ctxType = "saida";

    const money = findMoney(rest);
    if (money.length === 0) {
      // Linha de continuação (nome do favorecido, complemento) do lançamento anterior
      if (last && !lineDate && continuation < 2 && !NOISE_RE.test(norm) && !isBalanceOrTotalLine(norm) && /[A-Z]{3,}/.test(norm) && norm.length < 90) {
        // remove data/hora do complemento: "02/01 10:15 JOAO DA SILVA" -> "JOAO DA SILVA"
        const extra = line.trim().replace(/^(\d{1,2}\/\d{1,2}(\/\d{2,4})?\s+)?(\d{2}:\d{2}(:\d{2})?\s+)?/, "").trim();
        last.description = `${last.description} - ${extra}`.slice(0, 500);
        last.raw += `\n${line}`;
        if (!last.counterpart) last.counterpart = extractCounterpart(extra) ?? (/[A-Za-zÀ-ÿ]{3,}/.test(extra) ? extra.slice(0, 180) : null);
        if (!last.bankTransactionId) last.bankTransactionId = extractBankTxId(line);
        continuation++;
      }
      return;
    }

    let description = rest.slice(0, money[0].index).replace(/\s+/g, " ").replace(/^[\s\-:|]+|[\s\-:|]+$/g, "").trim();
    // Coluna "Documento" ao final do histórico (layout comum em PDFs): "Pix - Recebido 123456"
    let docColumn: string | null = null;
    const docMatch = description.match(/\s(\d{5,20})$/);
    if (docMatch && /[A-Za-zÀ-ÿ]{3,}/.test(description.slice(0, docMatch.index))) {
      docColumn = docMatch[1];
      description = description.slice(0, docMatch.index).trim();
    }
    if (isBalanceOrTotalLine(description || normRest) || /^(ENTRADAS?|SAIDAS?)$/.test(normalizeText(description))) {
      // Apenas linhas de SALDO atualizam o saldo de referência (totais não).
      if (/SALDO|S A L D O|^SDO\b/.test(normalizeText(description || normRest))) {
        const b = money[money.length - 1];
        prevBalance = b.sign === -1 ? -b.value : b.value;
      }
      last = null;
      return;
    }
    if (!currentDate || !/[A-Za-zÀ-ÿ]{2,}/.test(description) || NOISE_RE.test(normalizeText(description))) return;

    const amt = money[0];
    let balance: number | null = null;
    if (money.length >= 2) {
      const b = money[money.length - 1];
      balance = b.sign === -1 ? -b.value : b.value;
    }
    if (amt.value <= 0) return;

    let type: TxType | null = amt.sign === -1 ? "saida" : amt.sign === 1 ? "entrada" : null;
    let reviewNote: string | null = null;
    if (!type && balance !== null && prevBalance !== null) {
      const delta = round2(balance - prevBalance);
      if (Math.abs(delta - amt.value) < 0.01) type = "entrada";
      else if (Math.abs(delta + amt.value) < 0.01) type = "saida";
    }
    if (!type && ctxType) type = ctxType;
    const cls = classify(description, type);
    if (!type) {
      type = cls.type;
      if (!type) {
        type = "saida";
        reviewNote = "Tipo não identificado no extrato — confira se é entrada ou saída.";
      } else reviewNote = "Tipo inferido pela descrição — confira.";
    } else if (cls.conflict) {
      reviewNote = "A descrição sugere um tipo diferente do sinal do extrato — confira.";
    }
    const finalCls = cls.type === type ? cls : classify(description, type);
    if (balance !== null) prevBalance = balance;

    const parsed: ParsedLine = {
      lineNumber: idx + 1,
      date: currentDate,
      description: description.slice(0, 500),
      type,
      operation: finalCls.operation ?? (type === "entrada" ? "outros_creditos" : "outros_debitos"),
      amount: amt.value,
      balance,
      counterpart: extractCounterpart(description),
      bankTransactionId: extractBankTxId(rest) ?? docColumn,
      raw: line,
      reviewNote,
    };
    lines.push(parsed);
    last = parsed;
    continuation = 0;
  });

  if (lines.length === 0) warnings.push("Nenhuma movimentação reconhecida no texto do arquivo.");
  return { method, lines, account, periodStart: period.start, periodEnd: period.end, warnings };
}
