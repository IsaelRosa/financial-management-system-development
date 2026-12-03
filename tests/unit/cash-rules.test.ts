import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeCash, closingDifference, isCashMethodName, cashOperationsFor, isCashOperation } from "../../src/lib/cash-rules.ts";
import { can, allowedPath } from "../../src/lib/permissions.ts";
import { businessToday, endOfBusinessDay, parseMoney, startOfBusinessDay, isISODate } from "../../src/lib/server-time.ts";

test("datas no fuso da instituição (America/Sao_Paulo), independentes do fuso do servidor", () => {
  assert.equal(businessToday(new Date("2026-12-03T00:34:00Z")), "2026-12-02"); // 21:34 em Brasília
  assert.equal(startOfBusinessDay("2026-12-02").toISOString(), "2026-12-02T03:00:00.000Z");
  assert.equal(endOfBusinessDay("2026-12-02").toISOString(), "2026-12-03T02:59:59.999Z");
  assert.equal(endOfBusinessDay("2026-12-31").toISOString(), "2027-01-01T02:59:59.999Z");
  assert.equal(isISODate("2026-02-30"), false);
  assert.equal(isISODate("2026-02-28"), true);
});

test("validação estrita de valores monetários", () => {
  assert.equal(parseMoney("150.00"), 150);
  assert.equal(parseMoney("150,5"), 150.5);
  assert.equal(parseMoney(0), null);
  assert.equal(parseMoney(0, { allowZero: true }), 0);
  assert.equal(parseMoney(-1), null);
  assert.equal(parseMoney(1.234), null);
  assert.equal(parseMoney("abc"), null);
  assert.equal(parseMoney(1e12), null);
  assert.equal(parseMoney(0.1 + 0.2), 0.3); // ruído de ponto flutuante é tolerado e arredondado
  assert.equal(parseMoney(10.005), null); // 3ª casa real é recusada
});

test("saldo esperado = inicial + entradas − saídas (somente dinheiro altera a gaveta)", () => {
  const s = summarizeCash("100.00", [
    { type: "entrada", amount: "150.00", isCash: true },
    { type: "entrada", amount: 0.1, isCash: true },
    { type: "entrada", amount: 0.2, isCash: true },
    { type: "saida", amount: "40.50", isCash: true },
    { type: "entrada", amount: "300.00", isCash: false }, // PIX
    { type: "saida", amount: "20.00", isCash: true, afterClosing: true }, // ajuste posterior
  ]);
  assert.equal(s.opening, 100);
  assert.equal(s.cashIn, 150.3);
  assert.equal(s.cashOut, 40.5);
  assert.equal(s.totalIn, 450.3);
  assert.equal(s.otherIn, 300);
  assert.equal(s.expected, 209.8); // 100 + 150.30 − 40.50, sem erro de ponto flutuante
  assert.equal(s.count, 5);
});

test("caixa sem movimentações: esperado = saldo inicial (inclusive zero)", () => {
  assert.equal(summarizeCash(0, []).expected, 0);
  assert.equal(summarizeCash("250.00", []).expected, 250);
  assert.equal(summarizeCash(0, []).count, 0);
});

test("diferença de fechamento em centavos", () => {
  assert.equal(closingDifference(209.8, 209.8), 0);
  assert.equal(closingDifference(200, 209.8), -9.8);
  assert.equal(closingDifference(210.1, 209.8), 0.3);
});

test("forma de pagamento em espécie", () => {
  assert.equal(isCashMethodName("Dinheiro"), true);
  assert.equal(isCashMethodName("Espécie"), true);
  assert.equal(isCashMethodName(null), true);
  assert.equal(isCashMethodName("PIX"), false);
});

test("operações de caixa por tipo; ajustes reservados", () => {
  assert.deepEqual(cashOperationsFor("entrada"), ["recebimento_dinheiro", "recebimento_clientes", "recebimento_servicos", "outras_entradas"]);
  assert.deepEqual(cashOperationsFor("saida"), ["pagamento_dinheiro", "despesas_operacionais", "retirada", "outras_saidas"]);
  assert.ok(cashOperationsFor("saida", true).includes("ajuste_saida"));
  assert.equal(isCashOperation("hack"), false);
});

test("RBAC: administrador × secretária × financeiro × consulta", () => {
  const admin = { role: "admin" };
  const sec = { role: "secretaria", cashOutAllowed: false };
  const secOut = { role: "secretaria", cashOutAllowed: true };
  const fin = { role: "financeiro" };
  const cons = { role: "consulta" };
  for (const p of ["cash.open", "cash.close", "cash.adjust", "cash.view_all", "audit.view", "users.manage"] as const) assert.equal(can(admin, p), true, p);
  for (const p of ["cash.open", "cash.close", "cash.adjust", "cash.view_all", "finance.read", "statement.import", "cash.register_out"] as const) assert.equal(can(sec, p), false, p);
  assert.equal(can(sec, "cash.register_in"), true);
  assert.equal(can(sec, "cash.attach"), true);
  assert.equal(can(secOut, "cash.register_out"), true);
  assert.equal(can(fin, "cash.open"), false);
  assert.equal(can(fin, "cash.close"), false);
  assert.equal(can(fin, "statement.import"), true);
  assert.equal(can(cons, "cash.register_in"), false);
  assert.equal(can(cons, "statement.import"), false);
  assert.equal(can({ role: "hacker" }, "cash.view_own"), false);
  assert.equal(can(null, "cash.view_own"), false);
  // telas
  assert.equal(allowedPath(sec, "/caixa"), true);
  assert.equal(allowedPath(sec, "/lancamentos"), false);
  assert.equal(allowedPath(sec, "/"), false);
  assert.equal(allowedPath(fin, "/lancamentos"), true);
});
