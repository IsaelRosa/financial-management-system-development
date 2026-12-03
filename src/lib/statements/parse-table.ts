import { classify, extractBankTxId, extractCounterpart, isBalanceOrTotalLine } from "./classify.ts";
import { normalizeText, parseAmount, parseDate, round2 } from "./normalize.ts";
import { detectAccount, detectPeriod } from "./parse-text.ts";
import type { ParsedLine, ParsedStatement } from "./types.ts";
import type { TxType } from "./operations.ts";

export type Cell = string | number | boolean | Date | null | undefined;

type ColumnMap = {
  date: number;
  description: number | null;
  amount: number | null;
  credit: number | null;
  debit: number | null;
  balance: number | null;
  document: number | null;
  counterpart: number | null;
  indicator: number | null;
  extraDescription: number[];
};

const H = {
  date: /^(DATA|DT|DATE)(\b|$)|^DATA (DO |DA )?(LANC|MOV|TRANS|OPER|CONTABIL|PAGAMENTO|EFETIV)/,
  description: /HISTORICO|DESCRICAO|^LANCAMENTO|^LANCAMENTOS$|MEMO|DETALHE|TITULO|DESCRIPTION|^OPERACAO$|^TRANSACAO$|ESTABELECIMENTO|^MOVIMENTACAO$/,
  amount: /^(VALOR|VLR|MONTANTE|AMOUNT|QUANTIA|IMPORTANCIA)(\b|$)/,
  credit: /^(CREDITO|CREDITOS|ENTRADAS?|C|VALOR CREDITO|CREDIT)$/,
  debit: /^(DEBITO|DEBITOS|SAIDAS?|D|VALOR DEBITO|DEBIT)$/,
  balance: /SALDO|BALANCE/,
  document: /DOCUMENTO|^DOC\b|^DOCTO\b|^N(R|O|UM|UMERO)?\.? ?DOC|IDENTIFICADOR|^ID( |$)|NSU|AUTENTICACAO|^CODIGO|FITID|ID DA TRANSACAO|ID TRANSACAO/,
  counterpart: /FAVORECIDO|PAGADOR|BENEFICIARIO|REMETENTE|DESTINATARIO|CONTRAPARTE|^NOME|ORIGEM \/ DESTINO|ORIGEM\/DESTINO/,
  indicator: /^(TIPO|NATUREZA|D\/C|C\/D|SINAL|CREDITO\/DEBITO|DEBITO\/CREDITO|TIPO DE TRANSACAO)$/,
  extra: /^(COMPLEMENTO|DETALHES?|INFORMACOES?( ADICIONAIS)?|OBS(ERVACAO)?)$/,
};

function cellText(c: Cell): string {
  if (c === null || c === undefined) return "";
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  return String(c).trim();
}

function mapHeader(row: Cell[]): ColumnMap | null {
  // "Crédito (R$)" -> "CREDITO"; "Docto." -> "DOCTO"
  const names = row.map((c) =>
    normalizeText(cellText(c))
      .replace(/\(.*?\)/g, " ")
      .replace(/R\$/g, " ")
      .replace(/[.:]+$/g, "")
      .replace(/\s+/g, " ")
      .trim()
  );
  const find = (re: RegExp, exclude: number[] = []) => names.findIndex((n, i) => n && !exclude.includes(i) && re.test(n));
  const date = find(H.date);
  if (date < 0) return null;
  const used = [date];
  const credit = find(H.credit, used);
  if (credit >= 0) used.push(credit);
  const debit = find(H.debit, used);
  if (debit >= 0) used.push(debit);
  const balance = find(H.balance, used);
  if (balance >= 0) used.push(balance);
  const amount = find(H.amount, used);
  if (amount >= 0) used.push(amount);
  const indicator = find(H.indicator, used);
  if (indicator >= 0) used.push(indicator);
  const document = find(H.document, used);
  if (document >= 0) used.push(document);
  const counterpart = find(H.counterpart, used);
  if (counterpart >= 0) used.push(counterpart);
  const description = find(H.description, used);
  if (description >= 0) used.push(description);
  const extraDescription = names.map((n, i) => (n && !used.includes(i) && H.extra.test(n) ? i : -1)).filter((i) => i >= 0);
  if (amount < 0 && credit < 0 && debit < 0) return null;
  return {
    date,
    description: description >= 0 ? description : null,
    amount: amount >= 0 ? amount : null,
    credit: credit >= 0 ? credit : null,
    debit: debit >= 0 ? debit : null,
    balance: balance >= 0 ? balance : null,
    document: document >= 0 ? document : null,
    counterpart: counterpart >= 0 ? counterpart : null,
    indicator: indicator >= 0 ? indicator : null,
    extraDescription,
  };
}

/** Sem cabeçalho: deduz colunas pelo conteúdo (data, valor, texto mais longo). */
function inferColumns(rows: Cell[][], year: number): ColumnMap | null {
  const sample = rows.slice(0, 200);
  const width = Math.max(0, ...sample.map((r) => r.length));
  const score = (fn: (c: Cell) => boolean) => Array.from({ length: width }, (_, i) => sample.filter((r) => fn(r[i])).length);
  const dates = score((c) => !!parseDate(c instanceof Date || typeof c === "number" ? c : cellText(c), year) && !(typeof c === "number" && c < 20000));
  const money = score((c) => {
    if (typeof c === "number") return c !== 0;
    const t = cellText(c);
    return /\d[,.]\d{2}\s*[CD-]?$/.test(t) && !!parseAmount(t);
  });
  const texty = score((c) => /[A-Za-zÀ-ÿ]{3,}/.test(cellText(c)));
  const date = dates.indexOf(Math.max(...dates));
  if (date < 0 || dates[date] < Math.max(2, sample.length * 0.3)) return null;
  const moneyCols = money.map((v, i) => ({ v, i })).filter((x) => x.i !== date && x.v >= Math.max(2, sample.length * 0.3));
  if (!moneyCols.length) return null;
  const description = texty.map((v, i) => ({ v, i })).filter((x) => x.i !== date && !moneyCols.some((m) => m.i === x.i)).sort((a, b) => b.v - a.v)[0]?.i ?? null;
  return {
    date,
    description,
    amount: moneyCols[0].i,
    credit: null,
    debit: null,
    balance: moneyCols.length > 1 ? moneyCols[moneyCols.length - 1].i : null,
    document: null,
    counterpart: null,
    indicator: null,
    extraDescription: [],
  };
}

function indicatorType(v: Cell): TxType | null {
  const t = normalizeText(cellText(v));
  if (!t) return null;
  if (/^(C|CR|CRED|CREDITO|ENTRADA|E|RECEITA|\+)$/.test(t)) return "entrada";
  if (/^(D|DB|DEB|DEBITO|SAIDA|S|DESPESA|-)$/.test(t)) return "saida";
  return null;
}

/** Interpreta planilhas/CSV já convertidos em matriz de células. */
export function parseTableStatement(rows: Cell[][], method: ParsedStatement["method"], contextText = ""): ParsedStatement {
  const warnings: string[] = [];
  const allText = contextText || rows.slice(0, 40).map((r) => r.map(cellText).join(" ")).join("\n");
  const period = detectPeriod(allText);
  const year = period.end ? Number(period.end.slice(0, 4)) : new Date().getFullYear();

  let headerIdx = -1;
  let map: ColumnMap | null = null;
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    const m = mapHeader(rows[i]);
    if (m) {
      headerIdx = i;
      map = m;
      break;
    }
  }
  if (!map) {
    map = inferColumns(rows, year);
    if (map) warnings.push("Cabeçalho não encontrado; colunas deduzidas pelo conteúdo — revise os dados.");
  }
  if (!map) {
    return { method, lines: [], account: detectAccount(allText), periodStart: period.start, periodEnd: period.end, warnings: ["Não foi possível identificar as colunas de data e valor do arquivo."] };
  }

  const lines: ParsedLine[] = [];
  let prevBalance: number | null = null;
  const amountCol = map.amount;
  const amountColumnSigned =
    amountCol !== null &&
    rows.slice(headerIdx + 1).some((r) => {
      const desc = map.description !== null ? cellText(r?.[map.description]) : "";
      if (isBalanceOrTotalLine(desc)) return false;
      return parseAmount(r?.[amountCol] as never)?.sign === -1;
    });
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.every((c) => cellText(c) === "")) continue;
    const date = parseDate(r[map.date] instanceof Date || typeof r[map.date] === "number" ? r[map.date] : cellText(r[map.date]), year);
    if (!date) continue;
    let description = map.description !== null ? cellText(r[map.description]) : "";
    for (const ex of map.extraDescription) {
      const extra = cellText(r[ex]);
      if (extra) description = `${description} - ${extra}`;
    }
    const counterpartCol = map.counterpart !== null ? cellText(r[map.counterpart]) : "";
    if (!description) description = counterpartCol || "Movimentação";
    const balanceParsed = map.balance !== null ? parseAmount(r[map.balance] as never) : null;
    const balance = balanceParsed ? (balanceParsed.sign === -1 ? -balanceParsed.value : balanceParsed.value) : null;

    if (isBalanceOrTotalLine(description)) {
      if (balance !== null) prevBalance = balance;
      else if (map.amount !== null) {
        const a = parseAmount(r[map.amount] as never);
        if (a && /SALDO/.test(normalizeText(description))) prevBalance = a.sign === -1 ? -a.value : a.value;
      }
      continue;
    }

    let amount = 0;
    let type: TxType | null = null;
    if (map.credit !== null || map.debit !== null) {
      const c = map.credit !== null ? parseAmount(r[map.credit] as never) : null;
      const d = map.debit !== null ? parseAmount(r[map.debit] as never) : null;
      if (c && c.value > 0) {
        amount = c.value;
        type = c.sign === -1 ? "saida" : "entrada";
      } else if (d && d.value > 0) {
        amount = d.value;
        type = "saida";
      }
    }
    if (!amount && map.amount !== null) {
      const a = parseAmount(r[map.amount] as never);
      if (a && a.value > 0) {
        amount = a.value;
        if (a.sign === -1) type = "saida";
        else if (typeof r[map.amount] === "string" && /^\s*\+|C\s*$/i.test(r[map.amount] as string)) type = "entrada";
        // Coluna com sinal (há negativos em outras linhas): positivo sem sinal = entrada.
        else if (amountColumnSigned) type = "entrada";
        else type = null;
      }
    }
    if (!amount) continue;
    const ind = map.indicator !== null ? indicatorType(r[map.indicator]) : null;
    if (ind) type = ind;

    let reviewNote: string | null = null;
    if (!type && balance !== null && prevBalance !== null) {
      const delta = round2(balance - prevBalance);
      if (Math.abs(delta - amount) < 0.01) type = "entrada";
      else if (Math.abs(delta + amount) < 0.01) type = "saida";
    }
    const cls = classify(description, type);
    if (!type) {
      if (cls.type) {
        type = cls.type;
        reviewNote = "Tipo inferido pela descrição — confira.";
      } else {
        type = "entrada";
        reviewNote = "Tipo não identificado no extrato — confira se é entrada ou saída.";
      }
    } else if (cls.conflict) reviewNote = "A descrição sugere um tipo diferente do sinal do extrato — confira.";
    const finalCls = cls.type === type ? cls : classify(description, type);
    if (balance !== null) prevBalance = balance;

    const docCol = map.document !== null ? cellText(r[map.document]) : "";
    lines.push({
      lineNumber: i + 1,
      date,
      description: description.slice(0, 500),
      type,
      operation: finalCls.operation ?? (type === "entrada" ? "outros_creditos" : "outros_debitos"),
      amount,
      balance,
      counterpart: (counterpartCol || extractCounterpart(description) || null)?.slice(0, 180) ?? null,
      bankTransactionId: (docCol && /\w/.test(docCol) && docCol !== "0" ? docCol.slice(0, 120) : null) ?? extractBankTxId(description),
      raw: r.map(cellText).join(" | ").slice(0, 1000),
      reviewNote,
    });
  }
  if (lines.length === 0) warnings.push("Nenhuma movimentação reconhecida nas linhas do arquivo.");
  return { method, lines, account: detectAccount(allText), periodStart: period.start, periodEnd: period.end, warnings };
}
