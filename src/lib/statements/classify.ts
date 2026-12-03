import { normalizeText } from "./normalize.ts";
import type { StatementOperation, TxType } from "./operations.ts";

type Rule = { op: StatementOperation; type: TxType; re: RegExp };

// Ordem importa: regras mais específicas primeiro. Textos já normalizados (maiúsculas, sem acento).
const RULES: Rule[] = [
  { op: "tarifa", type: "saida", re: /\b(TARIFA|TAR(IF)?\b|TAR\.|CESTA\b|PACOTE (DE )?SERV|MANUT(ENCAO|\.)? ?(DE )?CONTA|ANUIDADE|IOF\b|ENCARGOS?\b|JUROS\b|MULTA\b|TX\.? ?(ADM|BANC|MANUT|SERV)|TAXA (DE )?(MANUT|ADM|SERV|BANC))/ },
  { op: "saque", type: "saida", re: /\b(SAQUE|SAQ\b|SAQ\.|RETIRADA (EM )?(ESPECIE|DINHEIRO|CAIXA))/ },
  { op: "pix_recebido", type: "entrada", re: /(\bPIX\b.*\b(RECEB\w*|CRED\w*|ENTRADA|REC\b)|\bRECEB\w* (DE )?PIX|TRANSFERENCIA RECEBIDA PELO PIX|\bPIX\b.*\bDE: )/ },
  { op: "pix_enviado", type: "saida", re: /(\bPIX\b.*\b(ENVI\w*|EMITID\w*|PAGO|PAGAMENTO|DEB\w*|SAIDA|ENV\b|TRANSF\w* ENVIADA)|\bENVIO (DE )?PIX|TRANSFERENCIA ENVIADA PELO PIX|\bPIX\b.*\bPARA: )/ },
  { op: "deposito", type: "entrada", re: /\b(DEPOSITO|DEP\b|DEP\.|DEPOS\b)/ },
  { op: "transferencia_recebida", type: "entrada", re: /(\b(TED|DOC|TEF|TRANSF\w*|TRANSFERENCIA)\b.*\b(RECEB\w*|CRED\w*|ENTRADA|DE: )|\b(RECEB\w*|CRED\w*) (DE )?(TED|DOC|TEF|TRANSF\w*))/ },
  { op: "transferencia_realizada", type: "saida", re: /(\b(TED|DOC|TEF|TRANSF\w*|TRANSFERENCIA)\b.*\b(ENVI\w*|EMITID\w*|REALIZ\w*|DEB\w*|PARA: |SAIDA)|\b(ENVIO|EMISSAO) (DE )?(TED|DOC|TEF))/ },
  { op: "pagamento", type: "saida", re: /\b(PAGAMENTO|PAGTO|PGTO|PAG\b|PAG\.|BOLETO|TITULO|CONVENIO|DEB(ITO|\.)? AUT\w*|COMPRA|CARTAO|FATURA|GPS\b|DARF\b|DAS\b|TRIBUTO|IMPOSTO|CONTA DE (LUZ|AGUA|TELEFONE|ENERGIA))/ },
  { op: "recebimento_terceiros", type: "entrada", re: /\b(RECEBIMENTO|RECEB\b|COBRANCA|LIQUIDACAO|CREDITO (DE|EM)|CRED\b|CR\b|DEVOLUCAO|ESTORNO|RESGATE|RENDIMENTO|REND\b)/ },
];

const FAMILY_BY_TYPE: { re: RegExp; entrada: StatementOperation; saida: StatementOperation }[] = [
  { re: /\bPIX\b/, entrada: "pix_recebido", saida: "pix_enviado" },
  { re: /\b(TED|DOC|TEF|TRANSF\w*|TRANSFERENCIA)\b/, entrada: "transferencia_recebida", saida: "transferencia_realizada" },
];

export type Classification = {
  type: TxType | null;
  operation: StatementOperation | null;
  /** true quando a descrição sugere um tipo diferente do sinal informado */
  conflict: boolean;
};

/**
 * Classifica a operação. `knownType` vem do sinal/coluna do extrato (fonte mais confiável).
 * Sem `knownType`, a descrição define o tipo; se nada casar, retorna type=null.
 */
export function classify(description: string, knownType?: TxType | null): Classification {
  const d = normalizeText(description);
  const first = RULES.find((r) => r.re.test(d)) ?? null;
  if (!knownType) {
    if (first) return { type: first.type, operation: first.op, conflict: false };
    for (const f of FAMILY_BY_TYPE) if (f.re.test(d)) return { type: null, operation: null, conflict: false };
    return { type: null, operation: null, conflict: false };
  }
  const sameType = RULES.find((r) => r.type === knownType && r.re.test(d));
  if (sameType) return { type: knownType, operation: sameType.op, conflict: false };
  for (const f of FAMILY_BY_TYPE) if (f.re.test(d)) return { type: knownType, operation: f[knownType], conflict: !!first && first.type !== knownType };
  return {
    type: knownType,
    operation: knownType === "entrada" ? "outros_creditos" : "outros_debitos",
    conflict: !!first && first.type !== knownType,
  };
}

const ROLE_LABEL = /(?:\b(?:DE|PARA|REMETENTE|FAVORECIDO|PAGADOR|BENEFICIARIO|ORIGEM|DESTINO|DESTINATARIO)\s*[:\-]\s*)(.+)$/i;
const OP_PREFIX = /^(?:(?:PIX|TED|DOC|TEF|TRANSF\w*|TRANSFERENCIA|DEPOSITO|DEP|PAGAMENTO|PAGTO|PGTO|PAG|RECEBIMENTO|RECEB\w*|ENVIO|ENVIAD[OA]|RECEBID[OA]|EMITID[OA]|REALIZAD[OA]|QR\s*CODE|ESTATICO|DINAMICO|CREDITO|DEBITO|ELETRONICA|ELETR|ONLINE|INTERNET|MOBILE|APP|DE|PARA|EM|CONTA|C\/C|CC|PELO|POR|BOLETO|TITULO|SAIDA|ENTRADA)\b[\s.:\-/]*)+/i;

function cleanName(s: string): string | null {
  const out = s
    .replace(/\b\d{2}\/\d{2}(\/\d{2,4})?\b/g, " ")
    .replace(/\b\d{2}:\d{2}(:\d{2})?\b/g, " ")
    .replace(/\*{3}[\d.\-*]+/g, " ")
    .replace(/\b[\d.\-/]{5,}\b/g, " ")
    .replace(/\b(CPF|CNPJ|AG|AGENCIA|CONTA|CC|DOC|ID|NSU|AUT)\b[:.]?/gi, " ")
    .replace(/[|;]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-:.]+|[\s\-:.]+$/g, "")
    .trim();
  if (!/[A-Za-zÀ-ÿ]{3,}/.test(out)) return null;
  return out.slice(0, 180);
}

/** Extrai o nome do favorecido/pagador quando a descrição o contém. */
export function extractCounterpart(description: string): string | null {
  const d = description.trim();
  const labeled = d.match(ROLE_LABEL);
  if (labeled) return cleanName(labeled[1]);
  const parts = d.split(/\s+-\s+|\s*\|\s*/).map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    for (let i = parts.length - 1; i >= 1; i--) {
      const c = cleanName(parts[i]);
      if (c && !OP_PREFIX.test(c.toUpperCase() + " ")) return c;
    }
  }
  const nd = normalizeText(d);
  if (/^(PIX|TED|DOC|TEF|TRANSF|TRANSFERENCIA|DEPOSITO|RECEBIMENTO|PAGAMENTO)\b/.test(nd)) {
    const rest = d.replace(OP_PREFIX, "");
    if (rest && rest.length < d.length) return cleanName(rest);
  }
  return null;
}

/** Identificador bancário da transação quando presente no texto. */
export function extractBankTxId(text: string): string | null {
  const e2e = text.match(/\b(E\d{8}\d{12}[A-Za-z0-9]{11})\b/);
  if (e2e) return e2e[1];
  const labeled = text.match(/\b(?:DOC(?:UMENTO)?|N[RºO°]\.?\s*DOC|ID(?:ENTIFICADOR)?|NSU|AUT(?:ENTICACAO)?|PROTOCOLO|CONTROLE)\s*[:.#]?\s*([A-Za-z0-9][\w\-./]{3,40})/i);
  if (labeled && /\d/.test(labeled[1])) return labeled[1];
  return null;
}

/** Linhas de saldo/totais que não são movimentações. */
export function isBalanceOrTotalLine(description: string): boolean {
  const d = normalizeText(description);
  return /^(SALDO|S A L D O|SDO\b|TOTAL\b|SUBTOTAL|RESUMO|LIMITE)|SALDO (ANTERIOR|DO DIA|FINAL|ATUAL|INICIAL|EM C\/?C|DISPONIVEL|BLOQUEADO|TOTAL|PARCIAL|EM CONTA)|TOTAL (DE |DAS? )?(CREDITOS|DEBITOS|ENTRADAS|SAIDAS|LANCAMENTOS)/.test(d);
}
