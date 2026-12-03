#!/usr/bin/env node
/**
 * Testes ponta a ponta (HTTP + banco real) dos módulos de Extratos e Caixa Diário.
 * Pré-requisitos: servidor rodando (BASE_URL, padrão http://localhost:3210) e DATABASE_URL apontando
 * para um banco DE TESTE com as migrations aplicadas. NÃO execute contra produção.
 *
 *   node tests/e2e/run.mjs            (ou: npm run test:e2e)
 *   SKIP_OCR=1 node tests/e2e/run.mjs (pula o teste de OCR, que baixa o modelo de idioma)
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import pg from "pg";
import * as XLSX from "xlsx";
import { jsPDF } from "jspdf";
import { createCanvas } from "@napi-rs/canvas";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
for (const f of [".env.local", ".env"]) if (!process.env.DATABASE_URL && existsSync(path.join(root, f))) dotenv.config({ path: path.join(root, f), quiet: true });
const BASE = process.env.BASE_URL ?? "http://localhost:3210";
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

/* ----------------------------- mini framework ----------------------------- */
let passed = 0;
const failures = [];
const section = (t) => console.log(`\n\x1b[1m${t}\x1b[0m`);
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✔\x1b[0m ${name}`);
  } catch (e) {
    failures.push({ name, e });
    console.log(`  \x1b[31m✖ ${name}\x1b[0m\n      ${e?.message ?? e}`);
  }
}
function eq(actual, expected, msg = "") {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${msg} esperado ${JSON.stringify(expected)}, obtido ${JSON.stringify(actual)}`);
}
function ok(cond, msg) {
  if (!cond) throw new Error(msg);
}

/* ----------------------------- cliente HTTP ----------------------------- */
class Client {
  constructor(name) {
    this.name = name;
    this.cookie = "";
  }
  async req(method, url, body, { form } = {}) {
    const headers = { cookie: this.cookie };
    let payload;
    if (form) payload = form;
    else if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(BASE + url, { method, headers, body: payload, redirect: "manual" });
    const sc = res.headers.get("set-cookie");
    if (sc && sc.includes("ime_session=")) this.cookie = sc.split(";")[0];
    const ct = res.headers.get("content-type") ?? "";
    const data = ct.includes("json") ? await res.json() : await res.arrayBuffer();
    return { status: res.status, data, headers: res.headers };
  }
  get = (u) => this.req("GET", u);
  post = (u, b) => this.req("POST", u, b);
  put = (u, b) => this.req("PUT", u, b);
  del = (u) => this.req("DELETE", u);
  upload = (u, form) => this.req("POST", u, undefined, { form });
  async login(username, password) {
    const r = await this.post("/api/auth?action=login", { username, password });
    eq(r.status, 200, `login ${username}:`);
    return this;
  }
}
const fileForm = (name, content, fields = {}) => {
  const f = new FormData();
  f.append("file", new Blob([content]), name);
  for (const [k, v] of Object.entries(fields)) f.append(k, String(v));
  return f;
};
const cashForm = (data, files = []) => {
  const f = new FormData();
  f.append("data", JSON.stringify(data));
  for (const [name, buf] of files) f.append("files", new Blob([buf]), name);
  return f;
};
async function sqlError(q, params = []) {
  try {
    await db.query(q, params);
    return null;
  } catch (e) {
    return e.message;
  }
}

/* ----------------------------- arquivos de teste ----------------------------- */
const CSV = `Data;Histórico;Docto.;Crédito (R$);Débito (R$);Saldo (R$)
01/03/2026;SALDO ANTERIOR;;;;1.000,00
02/03/2026;PIX RECEBIDO - JOAO DA SILVA;E001;150,00;;1.150,00
03/03/2026;PIX ENVIADO - PAPELARIA CENTRAL;E002;;50,00;1.100,00
04/03/2026;TARIFA PACOTE DE SERVIÇOS;E003;;35,90;1.064,10
05/03/2026;DEPÓSITO EM DINHEIRO;E004;500,00;;1.564,10
06/03/2026;SAQUE BANCO24HORAS;E005;;200,00;1.364,10
07/03/2026;TED RECEBIDA - EMPRESA XYZ LTDA;E006;1.000,00;;2.364,10
08/03/2026;PAGAMENTO DE BOLETO CEMIG;E007;;120,00;2.244,10
`;
const TXT = `BANCO DO BRASIL   Agência: 1234-5   Conta corrente: 98765-4
Extrato de conta corrente   Período: 01/04/2026 a 30/04/2026
Data       Histórico                          Documento      Valor           Saldo
31/03/2026 Saldo Anterior                                                    500,00 C
02/04/2026 Pix - Recebido                     123456          80,00 C          580,00 C
           02/04 10:15 MARIA OLIVEIRA
03/04/2026 Pagamento de Boleto                654321          30,00 D          550,00 C
05/04/2026 Tarifa Mensal                      000001          12,50 D          537,50 C
`;
const OFX = `OFXHEADER:100
DATA:OFXSGML
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>001<BRANCHID>0001<ACCTID>00000-0</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20260501<DTEND>20260531
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260502<TRNAMT>250.00<FITID>OFX-1<MEMO>PIX RECEBIDO ANA</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260503<TRNAMT>-19.90<FITID>OFX-2<MEMO>TARIFA PACOTE</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

function sheet(rows) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Extrato");
  return wb;
}
const XLSX_ROWS = [
  ["Extrato - Banco Inter - Conta 00000-0"],
  ["Data Lançamento", "Descrição", "Valor", "Saldo"],
  ["10/06/2026", "Pix recebido: Paulo Souza", 300, 1300],
  ["11/06/2026", "Pagamento efetuado: Fatura cartão", -100.5, 1199.5],
  ["12/06/2026", "Transferência enviada: Fornecedor A", -99.5, 1100],
];
const XLSX_BUF = XLSX.write(sheet(XLSX_ROWS), { type: "buffer", bookType: "xlsx" });
const XLS_BUF = XLSX.write(sheet([["Data", "Histórico", "Valor"], ["15/07/2026", "DEPOSITO EM CHEQUE", "450,00"], ["16/07/2026", "SAQUE CAIXA ELETRONICO", "-60,00"]]), { type: "buffer", bookType: "biff8" });

function textPdf() {
  const doc = new jsPDF();
  doc.setFontSize(10);
  const lines = [
    "SANTANDER   Agencia: 0001   Conta: 00000-0",
    "Periodo: 01/08/2026 a 31/08/2026",
    "Data        Descricao                              Valor          Saldo",
    "01/08/2026  SALDO ANTERIOR                                      2.000,00",
    "03/08/2026  PIX RECEBIDO CARLOS LIMA               200,00 C      2.200,00",
    "04/08/2026  TARIFA MENSALIDADE PACOTE               25,00 D      2.175,00",
    "05/08/2026  TED ENVIADA FORNECEDOR B               175,00 D      2.000,00",
  ];
  lines.forEach((l, i) => doc.text(l, 10, 20 + i * 8));
  return Buffer.from(doc.output("arraybuffer"));
}
function scannedPdf() {
  const c = createCanvas(1240, 900);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 1240, 900);
  g.fillStyle = "#000";
  g.font = "34px sans-serif";
  ["EXTRATO BANCARIO", "Periodo: 01/09/2026 a 30/09/2026", "02/09/2026 PIX RECEBIDO JOSE 321,00 C", "03/09/2026 TARIFA PACOTE 15,00 D", "04/09/2026 DEPOSITO EM DINHEIRO 80,00 C"].forEach((t, i) => g.fillText(t, 60, 90 + i * 70));
  const png = c.toBuffer("image/png");
  const doc = new jsPDF({ unit: "px", format: [1240, 900] });
  doc.addImage(`data:image/png;base64,${png.toString("base64")}`, "PNG", 0, 0, 1240, 900);
  return Buffer.from(doc.output("arraybuffer"));
}
const PNG_RECEIPT = (() => {
  const c = createCanvas(40, 40);
  c.getContext("2d").fillRect(0, 0, 10, 10);
  return c.toBuffer("image/png");
})();

/* ================================ TESTES ================================ */
const admin = await new Client("admin").login("admin", "admin123");
const fin = await new Client("financeiro").login("financeiro", "gratia123");
const consulta = await new Client("consulta").login("consulta", "consulta123");

// Usuários de teste: secretária sem/ com permissão de saída
const stamp = Date.now().toString(36);
const mkUser = async (u, cashOutAllowed) => {
  const r = await admin.post("/api/catalog?resource=users", { name: `Secretária ${u}`, username: `${u}${stamp}`, password: "sec12345", role: "secretaria", cashOutAllowed });
  eq(r.status, 200, "criar usuário");
  return new Client(u).login(`${u}${stamp}`, "sec12345");
};
const sec = await mkUser("sec", false);
const sec2 = await mkUser("secout", true);

const catalog = (await admin.get("/api/catalog?resource=all")).data;
const bank = catalog.financialAccounts.find((a) => a.type === "corrente");
const caixa = catalog.financialAccounts.find((a) => a.type === "caixa");
const pix = catalog.paymentMethods.find((m) => m.name === "PIX");
const dinheiro = catalog.paymentMethods.find((m) => m.name === "Dinheiro");
ok(bank && caixa, "seed sem conta bancária/caixa");

section("RBAC e perfis");
await test("perfil inválido é recusado no backend", async () => {
  const r = await admin.post("/api/catalog?resource=users", { username: `x${stamp}`, password: "123456", role: "superuser" });
  eq(r.status, 400);
});
await test("secretária não acessa APIs financeiras gerais (backend)", async () => {
  for (const u of ["/api/dashboard", "/api/transactions", "/api/reports", "/api/wallets", "/api/cash", "/api/titles?kind=pagar", "/api/budgets", "/api/transfers", "/api/extratos", "/api/caixa/relatorios", "/api/audit"]) {
    eq((await sec.get(u)).status, 403, u);
  }
});
await test("catálogo para secretária não expõe lista de usuários", async () => {
  const r = await sec.get("/api/catalog?resource=all");
  eq(r.status, 200);
  eq(r.data.users.length, 1);
});
await test("módulos existentes seguem funcionando para admin/financeiro/consulta", async () => {
  for (const c of [admin, fin, consulta]) for (const u of ["/api/dashboard", "/api/transactions", "/api/reports", "/api/wallets", "/api/cash", "/api/titles?kind=pagar", "/api/transfers"]) eq((await c.get(u)).status, 200, `${c.name} ${u}`);
});
await test("telas novas e existentes renderizam (HTTP 200)", async () => {
  for (const p of ["/", "/caixa", "/caixa/historico", "/caixa/relatorios", "/extratos", "/extratos/historico", "/lancamentos", "/relatorios", "/dinheiro", "/cadastros"]) eq((await admin.get(p)).status, 200, p);
});

/* ------------------------------ MÓDULO 1 ------------------------------ */
section("Importação de extratos — formatos");
const imports = {};
async function uploadOk(name, buf, expectLines, extra = {}) {
  const r = await fin.upload("/api/extratos", fileForm(name, buf, { financialAccountId: bank.id, ...extra }));
  eq(r.status, 200, `${name} status (${r.data?.error ?? r.data?.import?.errorMessage ?? ""})`);
  eq(r.data.import.status, "em_revisao", `${name} situação`);
  eq(r.data.lines.length, expectLines, `${name} linhas`);
  imports[name] = r.data;
  return r.data;
}
await test("CSV (; Crédito/Débito, Latin-1): 7 movimentações, tipos e operações", async () => {
  const d = await uploadOk("extrato.csv", Buffer.from(CSV, "latin1"), 7);
  eq(d.lines.map((l) => [l.type, l.operation]), [
    ["entrada", "pix_recebido"], ["saida", "pix_enviado"], ["saida", "tarifa"], ["entrada", "deposito"], ["saida", "saque"], ["entrada", "transferencia_recebida"], ["saida", "pagamento"],
  ]);
  ok(d.lines.every((l) => l.status === "pendente"), "deveriam ser novas");
  ok(d.lines[0].suggestedChartAccountId, "categoria sugerida ausente");
});
await test("TXT (layout de PDF do BB): 3 movimentações + favorecido em linha de continuação", async () => {
  const d = await uploadOk("extrato-bb.txt", Buffer.from(TXT), 3);
  eq(d.lines[0].counterpart, "MARIA OLIVEIRA");
  eq(d.import.detectedAgency, "1234-5");
  ok(d.import.warnings.some((w) => w.includes("difere")), "deveria avisar conta divergente");
});
await test("OFX: 2 movimentações com FITID", async () => {
  const d = await uploadOk("extrato.ofx", Buffer.from(OFX), 2);
  eq(d.lines.map((l) => l.bankTransactionId), ["OFX-1", "OFX-2"]);
});
await test("XLSX: 3 movimentações com sinal numérico", async () => {
  const d = await uploadOk("extrato.xlsx", XLSX_BUF, 3);
  eq(d.lines.map((l) => [l.type, l.amountNum]), [["entrada", 300], ["saida", 100.5], ["saida", 99.5]]);
});
await test("XLS (BIFF8): 2 movimentações", async () => {
  const d = await uploadOk("extrato.xls", XLS_BUF, 2);
  eq(d.lines.map((l) => [l.type, l.operation]), [["entrada", "deposito"], ["saida", "saque"]]);
});
await test("PDF com texto: 3 movimentações", async () => {
  const d = await uploadOk("extrato.pdf", textPdf(), 3);
  eq(d.import.parseMethod, "pdf_texto");
  eq(d.lines.map((l) => [l.type, l.amountNum]), [["entrada", 200], ["saida", 25], ["saida", 175]]);
});
if (!process.env.SKIP_OCR) {
  await test("PDF digitalizado (imagem) lido via OCR", async () => {
    const r = await fin.upload("/api/extratos", fileForm("extrato-scan.pdf", scannedPdf(), { financialAccountId: bank.id }));
    ok(r.status === 200, `status ${r.status}: ${r.data?.error ?? r.data?.import?.errorMessage}`);
    eq(r.data.import.parseMethod, "pdf_ocr");
    ok(r.data.lines.length >= 2, `OCR leu ${r.data.lines.length} linhas`);
    ok(r.data.lines.some((l) => Math.abs(l.amountNum - 321) < 0.01 && l.type === "entrada"), "PIX de 321,00 não reconhecido");
    await fin.put(`/api/extratos?id=${r.data.import.id}&action=cancel`);
  });
}

section("Importação — arquivos inválidos e segurança");
await test("extensão não suportada (.exe) → 400", async () => eq((await fin.upload("/api/extratos", fileForm("a.exe", Buffer.from("MZ...."), { financialAccountId: bank.id }))).status, 400));
await test("executável disfarçado de .pdf → 400", async () => eq((await fin.upload("/api/extratos", fileForm("a.pdf", Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0]), { financialAccountId: bank.id }))).status, 400));
await test("PDF falso (texto com extensão .pdf) → 400", async () => eq((await fin.upload("/api/extratos", fileForm("a.pdf", Buffer.from("isto não é pdf"), { financialAccountId: bank.id }))).status, 400));
await test("CSV binário → 400", async () => eq((await fin.upload("/api/extratos", fileForm("a.csv", Buffer.from([0, 1, 2, 3, 0, 0]), { financialAccountId: bank.id }))).status, 400));
await test("arquivo vazio → 400", async () => eq((await fin.upload("/api/extratos", fileForm("a.csv", Buffer.alloc(0), { financialAccountId: bank.id }))).status, 400));
await test("XLSX com macro (vbaProject.bin) → 400", async () => {
  const withMacro = Buffer.concat([XLSX_BUF, Buffer.from("xl/vbaProject.bin")]);
  const r = await fin.upload("/api/extratos", fileForm("m.xlsx", withMacro, { financialAccountId: bank.id }));
  eq(r.status, 400);
  ok(/macro/i.test(r.data.error), r.data.error);
});
await test("arquivo acima do limite → 413", async () => eq((await fin.upload("/api/extratos", fileForm("big.csv", Buffer.alloc(11 * 1024 * 1024, 65), { financialAccountId: bank.id }))).status, 413));
await test("conta caixa não aceita extrato bancário → 400", async () => eq((await fin.upload("/api/extratos", fileForm("x.csv", Buffer.from(CSV), { financialAccountId: caixa.id }))).status, 400));
let errImport;
await test("erro de leitura é registrado (status erro) e permite nova tentativa", async () => {
  const r = await fin.upload("/api/extratos", fileForm("vazio.txt", Buffer.from("Documento sem movimentações\nApenas texto"), { financialAccountId: bank.id }));
  eq(r.status, 422);
  eq(r.data.import.status, "erro");
  errImport = r.data.import.id;
  const retry = await fin.put(`/api/extratos?id=${errImport}&action=retry`, {});
  eq(retry.status, 422);
  eq(retry.data.import.attempts, 2);
  eq((await fin.put(`/api/extratos?id=${errImport}&action=cancel`)).data.import.status, "cancelada");
});
await test("arquivo original fica fora de /public e só é baixado autenticado", async () => {
  const id = imports["extrato.csv"].import.id;
  const { rows } = await db.query("select stored_path from bank_statement_imports where id=$1", [id]);
  ok(!rows[0].stored_path.includes("public"), "armazenado em public");
  const r = await consulta.get(`/api/extratos/arquivo?id=${id}`);
  eq(r.status, 200);
  ok(r.headers.get("content-disposition").startsWith("attachment"), "deveria ser attachment");
  eq(r.headers.get("x-content-type-options"), "nosniff");
  eq((await new Client("anon").get(`/api/extratos/arquivo?id=${id}`)).status, 401);
  eq((await sec.get(`/api/extratos/arquivo?id=${id}`)).status, 403);
});
await test("permissões: consulta vê histórico mas não importa; secretária nada", async () => {
  eq((await consulta.get("/api/extratos")).status, 200);
  eq((await consulta.upload("/api/extratos", fileForm("x.csv", Buffer.from(CSV), { financialAccountId: bank.id }))).status, 403);
  eq((await sec.upload("/api/extratos", fileForm("x.csv", Buffer.from(CSV), { financialAccountId: bank.id }))).status, 403);
});
await test("descrição/texto bruto com dados pessoais só para administrador", async () => {
  const id = imports["extrato.csv"].import.id;
  ok(!("rawText" in (await fin.get(`/api/extratos?id=${id}`)).data.lines[0]), "financeiro não deveria ver rawText");
  ok("rawText" in (await admin.get(`/api/extratos?id=${id}`)).data.lines[0], "admin deveria ver rawText");
});

section("Importação — conferência, integração e duplicidades");
await test("confirmação com edição de descrição/tipo/categoria e linha ignorada", async () => {
  const d = imports["extrato.csv"];
  const receita = catalog.chartAccounts.find((c) => c.type === "receita" && c.name === "Doações de Terceiros e Padrinhos");
  const lines = d.lines.map((l, i) => ({ id: l.id, action: i === 4 ? "ignorar" : "importar", description: i === 0 ? "Doação João (editada)" : l.description, type: l.type, operation: l.operation, chartAccountId: i === 0 ? receita.id : l.chartAccountId }));
  const r = await fin.put(`/api/extratos?id=${d.import.id}&action=confirm`, { lines });
  eq(r.status, 200, r.data?.error);
  eq(r.data.result.imported, 6);
  eq(r.data.import.status, "concluida");
  eq([r.data.import.totalImported, r.data.import.totalIgnored, r.data.import.totalDuplicates], [6, 1, 0]);
  const { rows } = await db.query("select * from transactions where origin='importacao_extrato' and origin_ref_id=$1 order by date", [d.import.id]);
  eq(rows.length, 6);
  eq(rows[0].description, "Doação João (editada)");
  eq(rows[0].chart_account_id, receita.id);
  ok(rows.every((t) => t.dedup_key && t.attachment_url === `/api/extratos/arquivo?id=${d.import.id}` && t.financial_account_id === bank.id), "origem/referência ao arquivo");
  eq(rows.filter((t) => t.type === "entrada").length, 3, "entradas → receitas");
  eq(rows.filter((t) => t.type === "saida").length, 3, "saídas → despesas");
});
await test("confirmação dupla é bloqueada (409)", async () => {
  const d = imports["extrato.csv"];
  eq((await fin.put(`/api/extratos?id=${d.import.id}&action=confirm`, { lines: [] })).status, 409);
});
let reimport;
await test("reimportar o mesmo arquivo: 6 importadas viram duplicadas; a ignorada antes é sinalizada", async () => {
  const r = await fin.upload("/api/extratos", fileForm("extrato-copia.csv", Buffer.from(CSV, "latin1"), { financialAccountId: bank.id }));
  eq(r.status, 200);
  reimport = r.data;
  const dups = r.data.lines.filter((l) => l.status === "duplicada");
  eq(dups.length, 6);
  ok(dups.every((l) => /Já importada anteriormente/.test(l.duplicateReason)), "motivo da duplicidade");
  const ignored = r.data.lines.find((l) => l.status === "pendente");
  ok(ignored && /^Ignorada anteriormente na importação #/.test(ignored.reviewNote), "linha ignorada antes deveria ser sinalizada");
  ok(r.data.import.warnings.some((w) => w.includes("já foi importado")), "aviso de arquivo repetido");
});
await test("duplicidade não é importada em silêncio (exige confirmação explícita)", async () => {
  const l = reimport.lines[0];
  const r = await fin.put(`/api/extratos?id=${reimport.import.id}&action=confirm`, { lines: [{ id: l.id, action: "importar" }] });
  eq(r.status, 400);
  ok(/duplicidade/i.test(r.data.error), r.data.error);
});
await test("usuário decide: força 1 duplicada e ignora as demais", async () => {
  const lines = reimport.lines.map((l, i) => ({ id: l.id, action: i === 1 ? "importar" : "ignorar", confirmDuplicate: i === 1 }));
  eq(reimport.lines[1].status, "duplicada");
  const r = await fin.put(`/api/extratos?id=${reimport.import.id}&action=confirm`, { lines });
  eq(r.status, 200, r.data?.error);
  eq(r.data.import.status, "concluida_inconsistencias");
  eq([r.data.import.totalImported, r.data.import.totalDuplicates, r.data.import.totalIgnored], [1, 6, 1]);
  const { rows } = await db.query("select dedup_key from transactions where origin_ref_id=$1 and origin='importacao_extrato'", [reimport.import.id]);
  ok(rows[0].dedup_key.includes(":forcada:"), "chave rastreável da duplicidade forçada");
});
await test("possível duplicidade com lançamento manual (mesma data/valor/tipo)", async () => {
  const t = await fin.post("/api/transactions", { date: "2026-06-10", type: "entrada", financialAccountId: bank.id, description: "Recebimento manual Paulo", amount: 300 });
  eq(t.status, 200);
  const r = await fin.upload("/api/extratos", fileForm("extrato2.xlsx", XLSX_BUF, { financialAccountId: bank.id }));
  const line = r.data.lines.find((l) => l.amountNum === 300);
  eq(line.status, "duplicada");
  eq(line.duplicateOfTransactionId, t.data.id);
  await fin.put(`/api/extratos?id=${r.data.import.id}&action=cancel`);
});
await test("confirmações concorrentes da mesma importação: só uma vence", async () => {
  const d = imports["extrato.ofx"];
  const lines = d.lines.map((l) => ({ id: l.id, action: "importar" }));
  const rs = await Promise.all([fin.put(`/api/extratos?id=${d.import.id}&action=confirm`, { lines }), admin.put(`/api/extratos?id=${d.import.id}&action=confirm`, { lines })]);
  eq(rs.map((r) => r.status).sort(), [200, 409]);
  const { rows } = await db.query("select count(*)::int c from transactions where origin_ref_id=$1 and origin='importacao_extrato'", [d.import.id]);
  eq(rows[0].c, 2);
});
await test("duas importações em conferência do mesmo extrato: a segunda não duplica", async () => {
  const a = await fin.upload("/api/extratos", fileForm("pdfA.pdf", textPdf(), { financialAccountId: bank.id }));
  // "extrato.pdf" (já em conferência) e "pdfA.pdf" têm as mesmas linhas
  ok(a.data.lines.every((l) => l.status === "duplicada" && /conferência/.test(l.duplicateReason)), "deveria apontar importação em conferência");
  const first = imports["extrato.pdf"];
  eq((await fin.put(`/api/extratos?id=${first.import.id}&action=confirm`, { lines: first.lines.map((l) => ({ id: l.id, action: "importar" })) })).status, 200);
  const r2 = await fin.put(`/api/extratos?id=${a.data.import.id}&action=confirm`, { lines: a.data.lines.map((l) => ({ id: l.id, action: "importar", confirmDuplicate: false })) });
  eq(r2.status, 400, "duplicadas exigem confirmação explícita");
});

/* ------------------------------ MÓDULO 2 ------------------------------ */
section("Caixa Diário — abertura");
const today = (await admin.get("/api/caixa")).data.today;
await test("secretária e financeiro não abrem caixa (403)", async () => {
  eq((await sec.post("/api/caixa?action=open", { financialAccountId: caixa.id, openingBalance: 0 })).status, 403);
  eq((await fin.post("/api/caixa?action=open", { financialAccountId: caixa.id, openingBalance: 0 })).status, 403);
});
await test("validações: data futura, saldo negativo, conta não-caixa", async () => {
  eq((await admin.post("/api/caixa?action=open", { financialAccountId: caixa.id, openingBalance: 0, businessDate: "2999-01-01" })).status, 400);
  eq((await admin.post("/api/caixa?action=open", { financialAccountId: caixa.id, openingBalance: -5 })).status, 400);
  eq((await admin.post("/api/caixa?action=open", { financialAccountId: bank.id, openingBalance: 0 })).status, 400);
});
let session;
await test("admin abre o caixa com saldo inicial ZERO → ABERTO", async () => {
  const r = await admin.post("/api/caixa?action=open", { financialAccountId: caixa.id, openingBalance: 0, notes: "Abertura 07h30" });
  eq(r.status, 200, r.data?.error);
  session = r.data.session;
  eq(session.status, "aberto");
  eq(r.data.summary.expected, 0);
});
await test("segunda abertura simultânea para o mesmo caixa → 409", async () => {
  const rs = await Promise.all([admin.post("/api/caixa?action=open", { financialAccountId: caixa.id, openingBalance: 0 }), admin.post("/api/caixa?action=open", { financialAccountId: caixa.id, openingBalance: 0 })]);
  eq(rs.map((r) => r.status), [409, 409]);
});

section("Caixa Diário — movimentações e permissões");
let secMov;
await test("secretária registra entrada de R$ 150,00 (usuário/horário automáticos) com comprovante", async () => {
  const r = await sec.upload("/api/caixa?action=movement", cashForm({ sessionId: session.id, type: "entrada", operation: "recebimento_clientes", description: "Mensalidade - cliente", amount: 150, paymentMethodId: dinheiro.id }, [["recibo.png", PNG_RECEIPT]]));
  eq(r.status, 200, r.data?.error);
  secMov = r.data.movementId;
  const { rows } = await db.query("select m.*, t.origin, t.amount tamount, t.date tdate from cash_movements m join transactions t on t.id=m.transaction_id where m.id=$1", [secMov]);
  eq([rows[0].origin, rows[0].tamount, rows[0].created_by === null], ["caixa_diario", "150.00", false]);
  const att = await db.query("select count(*)::int c from cash_movement_attachments where movement_id=$1", [secMov]);
  eq(att.rows[0].c, 1);
});
await test("administrador vê a movimentação da secretária em tempo real", async () => {
  const r = await admin.get(`/api/caixa?accountId=${caixa.id}`);
  const m = r.data.current.movements.find((x) => x.id === secMov);
  ok(m && m.createdByName.startsWith("Secretária"), "não visível ao admin");
  eq(r.data.current.summary.expected, 150);
  ok(r.data.current.byUser.some((u) => u.name.startsWith("Secretária") && u.totalIn === 150), "por usuário");
});
await test("secretária vê só as próprias movimentações e não vê o painel/saldo", async () => {
  await admin.upload("/api/caixa?action=movement", cashForm({ sessionId: session.id, type: "entrada", operation: "recebimento_servicos", description: "Serviço admin", amount: 50 }));
  const r = await sec.get("/api/caixa");
  eq(r.data.current.summary, null);
  ok(r.data.current.movements.every((m) => m.createdByName.startsWith("Secretária sec")), "vê movimentos de outros");
  ok(!("openingBalance" in r.data.current.session), "não deveria ver saldo inicial");
});
await test("secretária sem permissão não registra saída (403); com permissão registra", async () => {
  eq((await sec.upload("/api/caixa?action=movement", cashForm({ sessionId: session.id, type: "saida", operation: "pagamento_dinheiro", description: "Compra", amount: 10 }))).status, 403);
  const r = await sec2.upload("/api/caixa?action=movement", cashForm({ sessionId: session.id, type: "saida", operation: "despesas_operacionais", description: "Material de limpeza", amount: 30 }));
  eq(r.status, 200, r.data?.error);
});
await test("saída em dinheiro maior que o saldo da gaveta é bloqueada (não-admin)", async () => {
  const r = await sec2.upload("/api/caixa?action=movement", cashForm({ sessionId: session.id, type: "saida", operation: "retirada", description: "Retirada grande", amount: 10000 }));
  eq(r.status, 409);
});
await test("validações: valor 0/negativo/3 casas, categoria incompatível, operação de ajuste", async () => {
  for (const amount of [0, -1, 1.234, "abc"]) eq((await sec.upload("/api/caixa?action=movement", cashForm({ sessionId: session.id, type: "entrada", operation: "outras_entradas", description: "Teste", amount }))).status, 400, `valor ${amount}`);
  eq((await sec.upload("/api/caixa?action=movement", cashForm({ sessionId: session.id, type: "entrada", operation: "retirada", description: "Teste", amount: 1 }))).status, 400);
  eq((await sec.upload("/api/caixa?action=movement", cashForm({ sessionId: session.id, type: "entrada", operation: "ajuste_entrada", description: "Teste", amount: 1 }))).status, 403);
});
await test("recebimento via PIX entra nos totais mas não na gaveta e vai para conta bancária", async () => {
  eq((await sec.upload("/api/caixa?action=movement", cashForm({ sessionId: session.id, type: "entrada", operation: "recebimento_clientes", description: "PIX cliente", amount: 200, paymentMethodId: pix.id }))).status, 400, "sem conta destino");
  const r = await sec.upload("/api/caixa?action=movement", cashForm({ sessionId: session.id, type: "entrada", operation: "recebimento_clientes", description: "PIX cliente", amount: 200, paymentMethodId: pix.id, destinationAccountId: bank.id }));
  eq(r.status, 200, r.data?.error);
  const s = (await admin.get("/api/caixa")).data.current.summary;
  eq([s.totalIn, s.cashIn, s.otherIn, s.cashOut, s.expected, s.count], [400, 200, 200, 30, 170, 4]);
  const { rows } = await db.query("select financial_account_id from cash_movements where id=$1", [r.data.movementId]);
  eq(rows[0].financial_account_id, bank.id);
});
await test("comprovante inválido (não-imagem/PDF) → 400", async () => {
  eq((await sec.upload("/api/caixa?action=movement", cashForm({ sessionId: session.id, type: "entrada", operation: "outras_entradas", description: "Teste", amount: 1 }, [["x.png", Buffer.from("MZ fake")]]))).status, 400);
});
await test("usuários comuns não alteram nem excluem lançamentos (API do caixa e de lançamentos)", async () => {
  eq((await sec.put("/api/caixa")).status, 405);
  eq((await sec.del("/api/caixa")).status, 405);
  const { rows } = await db.query("select transaction_id from cash_movements where id=$1", [secMov]);
  const tid = rows[0].transaction_id;
  eq((await fin.put(`/api/transactions?id=${tid}`, { amount: 1 })).status, 409);
  eq((await fin.put(`/api/transactions?id=${tid}&action=cancel`)).status, 409);
  eq((await admin.del(`/api/transactions?id=${tid}`)).status, 409);
  eq((await sec.put(`/api/transactions?id=${tid}`, { amount: 1 })).status, 403);
});
await test("banco bloqueia UPDATE/DELETE de movimentações e do lançamento vinculado (trigger)", async () => {
  ok(/CASH_MOVEMENT_IMMUTABLE/.test(await sqlError("update cash_movements set amount=1 where id=$1", [secMov])), "update permitido");
  ok(/CASH_MOVEMENT_IMMUTABLE/.test(await sqlError("delete from cash_movements where id=$1", [secMov])), "delete permitido");
  ok(/CASH_TRANSACTION_IMMUTABLE/.test(await sqlError("update transactions set amount=1 where origin='caixa_diario'")), "update tx permitido");
  ok(/APPEND_ONLY/.test(await sqlError("delete from cash_movement_attachments")), "delete anexo permitido");
});
await test("secretária anexa comprovante à própria movimentação; não à de outros", async () => {
  eq((await sec.upload("/api/caixa?action=attach", cashForm({ movementId: secMov }, [["recibo2.png", PNG_RECEIPT]]))).status, 200);
  const other = (await admin.get("/api/caixa")).data.current.movements.find((m) => !m.createdByName.startsWith("Secretária sec"));
  eq((await sec.upload("/api/caixa?action=attach", cashForm({ movementId: other.id }, [["r.png", PNG_RECEIPT]]))).status, 403);
});

section("Caixa Diário — fechamento, bloqueio e ajustes");
await test("secretária e financeiro não fecham o caixa (403)", async () => {
  eq((await sec.post("/api/caixa?action=close", { sessionId: session.id, countedValue: 170 })).status, 403);
  eq((await fin.post("/api/caixa?action=close", { sessionId: session.id, countedValue: 170 })).status, 403);
});
await test("fechamento sobre valores desatualizados → 409 STALE", async () => {
  const r = await admin.post("/api/caixa?action=close", { sessionId: session.id, countedValue: 170, expectedSeen: 100, countSeen: 2 });
  eq(r.status, 409);
  eq(r.data.code, "STALE");
});
await test("diferença sem justificativa → 400", async () => {
  const r = await admin.post("/api/caixa?action=close", { sessionId: session.id, countedValue: 160, expectedSeen: 170, countSeen: 4 });
  eq(r.status, 400);
  eq(r.data.code, "JUSTIFICATION_REQUIRED");
});
await test("fechamentos simultâneos com divergência: exatamente um sucesso", async () => {
  const body = { sessionId: session.id, countedValue: 160, expectedSeen: 170, countSeen: 4, differenceJustification: "Faltou troco de R$ 10 devolvido a cliente", closingNotes: "Fechamento do dia" };
  const rs = await Promise.all([admin.post("/api/caixa?action=close", body), admin.post("/api/caixa?action=close", body), admin.post("/api/caixa?action=close", body)]);
  eq(rs.map((r) => r.status).sort(), [200, 409, 409]);
  const done = rs.find((r) => r.status === 200).data;
  eq(done.session.status, "fechado");
  eq([done.summary.expected, done.session.countedValue, done.session.difference], [170, 160, -10]);
});
await test("após fechamento: novos lançamentos bloqueados para todos", async () => {
  eq((await sec.upload("/api/caixa?action=movement", cashForm({ sessionId: session.id, type: "entrada", operation: "outras_entradas", description: "Após fechamento", amount: 5 }))).status, 409);
  eq((await admin.upload("/api/caixa?action=movement", cashForm({ sessionId: session.id, type: "entrada", operation: "outras_entradas", description: "Após fechamento", amount: 5 }))).status, 409);
  eq((await sec.upload("/api/caixa?action=attach", cashForm({ movementId: secMov }, [["late.png", PNG_RECEIPT]]))).status, 403);
});
await test("fechamento imutável também no banco e no fechamento legado (Dinheiro Físico)", async () => {
  ok(/CASH_SESSION_CLOSED/.test(await sqlError("update cash_sessions set counted_value=170 where id=$1", [session.id])), "update da sessão permitido");
  ok(/CASH_SESSION_IMMUTABLE/.test(await sqlError("delete from cash_sessions where id=$1", [session.id])), "delete da sessão permitido");
  ok(/CASH_SESSION_CLOSED/.test(await sqlError("insert into cash_movements (session_id,type,operation,description,amount,financial_account_id,created_by) values ($1,'entrada','outras_entradas','x',1,$2,1)", [session.id, caixa.id])), "insert direto permitido");
  eq((await fin.post("/api/cash", { date: today, financialAccountId: caixa.id, countedValue: 999, systemBalance: 0 })).status, 409);
  const { rows } = await db.query("select counted_value, difference from cash_closings where date=$1 and financial_account_id=$2", [today, caixa.id]);
  eq([rows[0].counted_value, rows[0].difference], ["160.00", "-10.00"]);
});
await test("secretária não faz ajuste; admin sem justificativa → 400", async () => {
  eq((await sec.post("/api/caixa?action=adjust", { sessionId: session.id, type: "entrada", operation: "ajuste_entrada", description: "x", amount: 10, justification: "justificativa longa" })).status, 403);
  eq((await admin.post("/api/caixa?action=adjust", { sessionId: session.id, type: "entrada", operation: "ajuste_entrada", description: "Ajuste", amount: 10, justification: "curta" })).status, 400);
});
await test("ajuste excepcional do admin após fechamento: novo registro, original preservado, auditado", async () => {
  const r = await admin.post("/api/caixa?action=adjust", { sessionId: session.id, adjustsMovementId: secMov, type: "saida", operation: "ajuste_saida", description: "Estorno de lançamento em duplicidade", amount: 150, justification: "Recebimento lançado em duplicidade pela secretaria" });
  eq(r.status, 200, r.data?.error);
  const m = await db.query("select * from cash_movements where id=$1", [r.data.movementId]);
  eq([m.rows[0].kind, m.rows[0].after_closing, m.rows[0].adjusts_movement_id], ["ajuste", true, secMov]);
  const orig = await db.query("select amount from cash_movements where id=$1", [secMov]);
  eq(orig.rows[0].amount, "150.00");
  const a = await db.query("select justification from audit_logs where action='cash_adjustment' and record_id=$1", [r.data.movementId]);
  eq(a.rows[0].justification, "Recebimento lançado em duplicidade pela secretaria");
  const s = await db.query("select expected_balance, counted_value, status from cash_sessions where id=$1", [session.id]);
  eq([s.rows[0].expected_balance, s.rows[0].counted_value, s.rows[0].status], ["170.00", "160.00", "fechado"]);
});
await test("trilha de auditoria não pode ser apagada/alterada", async () => {
  ok(/APPEND_ONLY/.test(await sqlError("delete from audit_logs")), "delete permitido");
  ok(/APPEND_ONLY/.test(await sqlError("update audit_logs set action='x'")), "update permitido");
});
let caixa2;
await test("múltiplos caixas: abrir e fechar SEM movimentações (diferença zero)", async () => {
  const acc = await admin.post("/api/catalog?resource=finaccounts", { name: `Caixa 2 ${stamp}`, type: "caixa", initialBalance: 0 });
  caixa2 = acc.data;
  const o = await admin.post("/api/caixa?action=open", { financialAccountId: caixa2.id, openingBalance: 25.5 });
  eq(o.status, 200, o.data?.error);
  const c = await admin.post("/api/caixa?action=close", { sessionId: o.data.session.id, countedValue: 25.5, expectedSeen: 25.5, countSeen: 0 });
  eq(c.status, 200, c.data?.error);
  eq([c.data.session.status, c.data.summary.count, c.data.session.difference], ["fechado", 0, 0]);
});
await test("não é permitido reabrir/abrir caixa retroativo no mesmo dia", async () => {
  eq((await admin.post("/api/caixa?action=open", { financialAccountId: caixa2.id, openingBalance: 0 })).status, 409);
});

section("Relatórios e auditoria");
const q = `from=${today.slice(0, 8)}01&to=${today}`;
await test("relatório de movimentações por dia", async () => {
  const r = await admin.get(`/api/caixa/relatorios?report=movimentacoes-dia&${q}`);
  eq(r.status, 200);
  const d = r.data.days.find((x) => x.date === today);
  eq([d.entradas, d.saidas, d.count], [400, 180, 5]); // inclui ajuste pós-fechamento de 150
});
await test("relatório de entradas e saídas com filtros (usuário, tipo)", async () => {
  const secId = (await sec.get("/api/auth?action=me")).data.user.id;
  const r = await admin.get(`/api/caixa/relatorios?report=entradas-saidas&${q}&userId=${secId}&type=entrada`);
  eq([r.data.totals.entradas, r.data.totals.count], [350, 2]);
});
await test("relatório de fechamento e de diferenças", async () => {
  const f = await admin.get(`/api/caixa/relatorios?report=fechamentos&${q}`);
  eq(f.data.totals.closed, 2);
  const d = await admin.get(`/api/caixa/relatorios?report=diferencas&${q}`);
  eq(d.data.rows.length, 1);
  eq([d.data.rows[0].difference, d.data.totals.shortages], [-10, -10]);
  ok(d.data.rows[0].justification.includes("troco"), "justificativa no relatório");
});
await test("relatório por usuário", async () => {
  const r = await admin.get(`/api/caixa/relatorios?report=por-usuario&${q}`);
  ok(r.data.users.some((u) => u.user.startsWith("Secretária sec") && u.entradas === 350), JSON.stringify(r.data.users));
});
await test("relatório de extratos importados", async () => {
  const r = await admin.get(`/api/caixa/relatorios?report=extratos&${q}`);
  ok(r.data.totals.files >= 8 && r.data.totals.imported >= 9 && r.data.totals.duplicates >= 6, JSON.stringify(r.data.totals));
});
await test("relatório de conciliação bancária", async () => {
  const r = await admin.get(`/api/caixa/relatorios?report=conciliacao&from=2026-01-01&to=2026-12-31&accountId=${bank.id}`);
  eq(r.status, 200);
  const a = r.data.accounts[0];
  ok(a.reconciled >= 9, `conciliadas ${a.reconciled}`);
  ok(a.onlyInSystem.some((t) => t.description === "Recebimento manual Paulo"), "lançamento manual sem linha de extrato confirmada deve aparecer como 'somente no sistema'");
  ok(!a.onlyInSystem.some((t) => t.origin === "importacao_extrato"), "lançamentos importados devem estar conciliados");
  ok(a.pendingInBank.length >= 1, "deveria haver linhas pendentes (ignoradas/em conferência)");
});
await test("relatórios existentes filtram por origem", async () => {
  const r = await admin.get("/api/reports?from=2026-01-01&to=2026-12-31&origin=importacao_extrato");
  ok(r.data.movements.length >= 9 && r.data.movements.every((m) => m.origin === "importacao_extrato"), "filtro de origem");
});
await test("trilha de auditoria: usuário, ação, registro, valores e justificativa", async () => {
  const r = await admin.get(`/api/audit?${q}&action=cash_`);
  const actions = new Set(r.data.logs.map((l) => l.action));
  for (const a of ["cash_open", "cash_movement_create", "cash_close", "cash_adjustment", "cash_attachment_add"]) ok(actions.has(a), `faltou ${a}`);
  const close = r.data.logs.find((l) => l.action === "cash_close" && l.recordId === session.id);
  ok(close.oldData && close.newData && close.justification && close.userName, "campos da auditoria");
  eq((await fin.get("/api/audit")).status, 403);
});
await test("consulta vê relatórios de caixa; secretária não", async () => {
  eq((await consulta.get(`/api/caixa/relatorios?report=fechamentos&${q}`)).status, 200);
  eq((await sec.get(`/api/caixa/relatorios?report=fechamentos&${q}`)).status, 403);
});

/* ------------------------------ resumo ------------------------------ */
await db.end();
console.log(`\n${passed} passaram, ${failures.length} falharam`);
process.exit(failures.length ? 1 : 0);
