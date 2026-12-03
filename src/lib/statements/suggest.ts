import { descriptionKey, normalizeText } from "./normalize.ts";
import type { StatementOperation, TxType } from "./operations.ts";

export type ChartOption = { id: number; name: string; type: string; active: boolean };
export type HistoryEntry = { description: string; type: string; chartAccountId: number | null };

/** Mapa aprendido: chave da descrição -> categoria mais usada (por tipo). */
export function buildHistoryIndex(history: HistoryEntry[]): Map<string, number> {
  const counts = new Map<string, Map<number, number>>();
  for (const h of history) {
    if (!h.chartAccountId) continue;
    const key = `${h.type}|${descriptionKey(h.description)}`;
    if (key.endsWith("|")) continue;
    const m = counts.get(key) ?? new Map<number, number>();
    m.set(h.chartAccountId, (m.get(h.chartAccountId) ?? 0) + 1);
    counts.set(key, m);
  }
  const out = new Map<string, number>();
  for (const [k, m] of counts) out.set(k, [...m.entries()].sort((a, b) => b[1] - a[1])[0][0]);
  return out;
}

// Palavras-chave da descrição -> padrão do nome da categoria no plano de contas.
const KEYWORD_RULES: { when: RegExp; type: TxType; chart: RegExp }[] = [
  { when: /MENSALIDADE/, type: "entrada", chart: /MENSALIDADE/ },
  { when: /MATRICULA/, type: "entrada", chart: /MATRICULA/ },
  { when: /UNIFORME/, type: "entrada", chart: /UNIFORME/ },
  { when: /MATERIAL DIDATICO|APOSTILA/, type: "entrada", chart: /MATERIAL DIDATICO/ },
  { when: /DOACAO|DOACOES|PADRINHO|OFERTA|DIZIMO/, type: "entrada", chart: /DOACO|DOACAO/ },
  { when: /BAZAR/, type: "entrada", chart: /BAZAR/ },
  { when: /PIZZA/, type: "entrada", chart: /PIZZA/ },
  { when: /RIFA/, type: "entrada", chart: /RIFA/ },
  { when: /CURSO|FORMACAO/, type: "entrada", chart: /CURSO|FORMAC/ },
  { when: /CONTRIBUICAO|MEMBRO/, type: "entrada", chart: /CONTRIBUIC/ },
  { when: /DEVOLUCAO|ESTORNO/, type: "entrada", chart: /DEVOLUC/ },
  { when: /PAPELARIA|ESCRITORIO|KALUNGA/, type: "saida", chart: /ESCRITORIO/ },
  { when: /LIMPEZA|MANUTENCAO|REPARO|CONSERTO/, type: "saida", chart: /MANUTENCAO|LIMPEZA/ },
  { when: /OBRA|CONSTRUCAO|MATERIAL DE CONSTRUCAO|CIMENTO/, type: "saida", chart: /OBRA/ },
  { when: /SEGURANCA|VIGILANCIA|ALARME/, type: "saida", chart: /SEGURANCA/ },
  { when: /SALARIO|FOLHA|PROLABORE|DIARISTA|MAO DE OBRA/, type: "saida", chart: /MAO DE OBRA/ },
  { when: /ENERGIA|CEMIG|ENEL|COPEL|LIGHT|AGUA|SANEAMENTO|COPASA|SABESP|TELEFONE|INTERNET|VIVO|CLARO|TIM\b|OI\b/, type: "saida", chart: /INFRAESTRUTURA|DESPESAS OPERACIONAIS/ },
  { when: /CONTADOR|CONTABIL|ADVOCACIA|HONORARIO|SERVICO/, type: "saida", chart: /SERVICOS DE TERCEIROS/ },
  { when: /PEDAGOGIC|LIVRO|DIDATIC/, type: "saida", chart: /PEDAGOGIC/ },
];

const OPERATION_DEFAULTS: Partial<Record<StatementOperation, RegExp>> = {
  tarifa: /TARIFA|BANCARIA|DESPESAS ADMINISTRATIVAS|DESPESAS GERAIS/,
  recebimento_terceiros: /RECEBIMENTOS? DE TERCEIROS|REPASSE/,
  outros_creditos: /OUTRAS RECEITAS/,
  outros_debitos: /OUTRAS DESPESAS|DESPESAS GERAIS/,
};

/**
 * Sugere a categoria (conta do plano de contas) para uma movimentação importada.
 * Prioridade: histórico do próprio sistema > palavras-chave > padrão da operação.
 */
export function suggestChartAccount(
  line: { description: string; type: TxType; operation: StatementOperation; counterpart?: string | null },
  charts: ChartOption[],
  history: Map<string, number>
): number | null {
  const chartType = line.type === "entrada" ? "receita" : "despesa";
  const options = charts.filter((c) => c.active && c.type === chartType);
  if (!options.length) return null;
  const valid = new Set(options.map((c) => c.id));

  for (const text of [line.description, line.counterpart ?? ""]) {
    if (!text) continue;
    const hit = history.get(`${line.type}|${descriptionKey(text)}`);
    if (hit && valid.has(hit)) return hit;
  }
  const d = normalizeText(`${line.description} ${line.counterpart ?? ""}`);
  const byName = (re: RegExp) => options.find((c) => re.test(normalizeText(c.name)))?.id ?? null;
  for (const r of KEYWORD_RULES) {
    if (r.type === line.type && r.when.test(d)) {
      const id = byName(r.chart);
      if (id) return id;
    }
  }
  const def = OPERATION_DEFAULTS[line.operation];
  if (def) {
    const id = byName(def);
    if (id) return id;
  }
  return byName(line.type === "entrada" ? /OUTRAS RECEITAS/ : /OUTRAS DESPESAS|DESPESAS GERAIS/);
}
