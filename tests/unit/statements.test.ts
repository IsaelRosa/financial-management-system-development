import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAmount, parseDate, maskCPF, normalizeDescription } from "../../src/lib/statements/normalize.ts";
import { classify, extractCounterpart, extractBankTxId } from "../../src/lib/statements/classify.ts";
import { parseTextStatement } from "../../src/lib/statements/parse-text.ts";
import { parseTableStatement } from "../../src/lib/statements/parse-table.ts";
import { parseCSV, detectDelimiter, decodeText, parseOFX, sniffBinary, looksLikeText } from "../../src/lib/statements/text-formats.ts";

test("parseAmount: formatos BR, internacional e indicadores", () => {
  assert.deepEqual(parseAmount("1.234,56"), { value: 1234.56, sign: 0 });
  assert.deepEqual(parseAmount("-1.234,56"), { value: 1234.56, sign: -1 });
  assert.deepEqual(parseAmount("1.234,56 D"), { value: 1234.56, sign: -1 });
  assert.deepEqual(parseAmount("150,00 C"), { value: 150, sign: 1 });
  assert.deepEqual(parseAmount("(80,00)"), { value: 80, sign: -1 });
  assert.deepEqual(parseAmount("80,00-"), { value: 80, sign: -1 });
  assert.deepEqual(parseAmount("R$ 2.500,00"), { value: 2500, sign: 0 });
  assert.deepEqual(parseAmount("+ R$ 10,50"), { value: 10.5, sign: 1 });
  assert.deepEqual(parseAmount("-50.00"), { value: 50, sign: -1 });
  assert.deepEqual(parseAmount("1,234.56"), { value: 1234.56, sign: 0 });
  assert.deepEqual(parseAmount(-12.3), { value: 12.3, sign: -1 });
  assert.equal(parseAmount("abc"), null);
  assert.equal(parseAmount("12/01/2025"), null);
});

test("parseDate: variações e validação de datas inválidas", () => {
  assert.equal(parseDate("02/01/2025"), "2025-01-02");
  assert.equal(parseDate("02/01/25"), "2025-01-02");
  assert.equal(parseDate("2025-01-02"), "2025-01-02");
  assert.equal(parseDate("02.01.2025"), "2025-01-02");
  assert.equal(parseDate("02/01", 2024), "2024-01-02");
  assert.equal(parseDate("02 JAN 2025"), "2025-01-02");
  assert.equal(parseDate("02/FEV/2025"), "2025-02-02");
  assert.equal(parseDate("20250102120000[-3:BRT]"), "2025-01-02");
  assert.equal(parseDate(45659), "2025-01-02"); // serial do Excel
  assert.equal(parseDate("31/02/2025"), null);
  assert.equal(parseDate("texto"), null);
});

test("classify: entradas e saídas exigidas pela especificação", () => {
  assert.deepEqual(classify("PIX RECEBIDO JOAO").operation, "pix_recebido");
  assert.deepEqual(classify("Transferência recebida pelo Pix").operation, "pix_recebido");
  assert.deepEqual(classify("PIX ENVIADO MARIA").operation, "pix_enviado");
  assert.deepEqual(classify("TED RECEBIDA EMPRESA").operation, "transferencia_recebida");
  assert.deepEqual(classify("TRANSF ENVIADA CC 1234").operation, "transferencia_realizada");
  assert.deepEqual(classify("DEPOSITO EM DINHEIRO").operation, "deposito");
  assert.deepEqual(classify("SAQUE BANCO24HORAS").operation, "saque");
  assert.deepEqual(classify("PAGAMENTO DE BOLETO").operation, "pagamento");
  assert.deepEqual(classify("TARIFA PACOTE SERVICOS").operation, "tarifa");
  assert.deepEqual(classify("CESTA DE RELACIONAMENTO").operation, "tarifa");
  assert.deepEqual(classify("RECEBIMENTO COBRANCA").operation, "recebimento_terceiros");
  // Sinal manda; família PIX segue o sinal; descrição desconhecida vira "outros"
  assert.deepEqual(classify("PIX QR CODE", "entrada").operation, "pix_recebido");
  assert.deepEqual(classify("PIX QR CODE", "saida").operation, "pix_enviado");
  assert.deepEqual(classify("XPTO 123", "entrada").operation, "outros_creditos");
  assert.deepEqual(classify("XPTO 123", "saida").operation, "outros_debitos");
  assert.equal(classify("XPTO 123").type, null);
  assert.equal(classify("PIX RECEBIDO JOAO", "saida").conflict, true);
});

test("extração de favorecido, identificador e máscara de CPF", () => {
  assert.equal(extractCounterpart("Transferência recebida pelo Pix - JOAO DA SILVA - 123.456.789-00"), "JOAO DA SILVA");
  assert.equal(extractCounterpart("PIX ENVIADO PARA: MARIA SOUZA"), "MARIA SOUZA");
  assert.equal(extractCounterpart("TED Recebida - EMPRESA XYZ LTDA"), "EMPRESA XYZ LTDA");
  assert.equal(extractBankTxId("PIX E12345678202501021015ABCDEFGHIJK recebido"), "E12345678202501021015ABCDEFGHIJK");
  assert.equal(extractBankTxId("PAGTO DOC: 998877"), "998877");
  assert.equal(maskCPF("JOAO 123.456.789-00"), "JOAO ***.456.789-**");
  assert.equal(normalizeDescription("Pix - Recebido 10:15 João"), "PIX RECEBIDO JOAO");
});

const BB_PDF = `BANCO DO BRASIL
Agência: 1234-5   Conta corrente: 98765-4
Extrato de conta corrente   Período: 01/01/2025 a 31/01/2025
Data       Histórico                          Documento      Valor           Saldo
31/12/2024 Saldo Anterior                                                    1.000,00 C
02/01/2025 Pix - Recebido                     123456          150,00 C       1.150,00 C
           02/01 10:15 JOAO DA SILVA
03/01/2025 Pix - Enviado                      654321           50,00 D       1.100,00 C
           03/01 MARIA SOUZA
05/01/2025 Tarifa Pacote de Serviços          000001           35,90 D       1.064,10 C
06/01/2025 Saque Banco24Horas                                 200,00 D         864,10 C
07/01/2025 Depósito em dinheiro                               500,00 C       1.364,10 C
08/01/2025 Pagamento de Boleto CEMIG                          120,00 D       1.244,10 C
09/01/2025 TED Recebida - EMPRESA XYZ LTDA                  1.000,00 C       2.244,10 C
Página 1 de 1   Ouvidoria 0800 729 5678
31/01/2025 S A L D O                                                         2.244,10 C`;

test("texto (PDF estilo BB): C/D, linhas de continuação, saldos e conta", () => {
  const r = parseTextStatement(BB_PDF, "pdf_texto");
  assert.equal(r.lines.length, 7);
  assert.deepEqual(r.account, { bank: "Banco do Brasil", agency: "1234-5", account: "98765-4" });
  assert.equal(r.periodStart, "2025-01-01");
  const [pix, pixOut, tarifa, saque, dep, pag, ted] = r.lines;
  assert.equal(pix.date, "2025-01-02");
  assert.equal(pix.type, "entrada");
  assert.equal(pix.operation, "pix_recebido");
  assert.equal(pix.amount, 150);
  assert.equal(pix.balance, 1150);
  assert.equal(pix.description, "Pix - Recebido - JOAO DA SILVA");
  assert.equal(pix.counterpart, "JOAO DA SILVA");
  assert.equal(pix.bankTransactionId, "123456");
  assert.equal(pixOut.counterpart, "MARIA SOUZA");
  assert.equal(pixOut.type, "saida");
  assert.equal(pixOut.operation, "pix_enviado");
  assert.equal(tarifa.operation, "tarifa");
  assert.equal(tarifa.amount, 35.9);
  assert.equal(saque.operation, "saque");
  assert.equal(dep.operation, "deposito");
  assert.equal(dep.type, "entrada");
  assert.equal(pag.operation, "pagamento");
  assert.equal(ted.operation, "transferencia_recebida");
  assert.equal(ted.amount, 1000);
  assert.equal(ted.counterpart, "EMPRESA XYZ LTDA");
  assert.ok(r.lines.every((l) => l.reviewNote === null));
});

test("texto (estilo Itaú): sinal deduzido pela variação do saldo", () => {
  const txt = `ITAU UNIBANCO  agência 0001 conta 12345-6
data       lançamento                     valor (R$)    saldo (R$)
02/01/2025 SALDO ANTERIOR                               1.000,00
02/01/2025 PIX TRANSF JOAO 02/01           150,00       1.150,00
03/01/2025 SISPAG FORNECEDOR XYZ            80,00       1.070,00
04/01/2025 DIVERSOS ABC                    -20,00`;
  const r = parseTextStatement(txt);
  assert.equal(r.lines.length, 3);
  assert.equal(r.lines[0].type, "entrada");
  assert.equal(r.lines[0].operation, "pix_recebido");
  assert.equal(r.lines[1].type, "saida");
  assert.equal(r.lines[2].type, "saida");
  assert.equal(r.account.bank, "Itaú");
});

test("texto (estilo Nubank): contexto 'Total de entradas/saídas'", () => {
  const txt = `02 JAN 2025 Total de entradas + 150,00
Transferência recebida pelo Pix JOAO DA SILVA 150,00
Total de saídas - 45,90
Compra no débito PADARIA PAO BOM 45,90
03 JAN 2025 Total de saídas - 10,00
Transferência enviada pelo Pix MARIA 10,00`;
  const r = parseTextStatement(txt);
  assert.equal(r.lines.length, 3);
  assert.deepEqual(r.lines.map((l) => [l.date, l.type, l.operation, l.amount]), [
    ["2025-01-02", "entrada", "pix_recebido", 150],
    ["2025-01-02", "saida", "pagamento", 45.9],
    ["2025-01-03", "saida", "pix_enviado", 10],
  ]);
});

test("texto sem movimentações gera aviso e nenhuma linha", () => {
  const r = parseTextStatement("Documento qualquer\nsem valores");
  assert.equal(r.lines.length, 0);
  assert.ok(r.warnings.length > 0);
});

test("CSV estilo Nubank (vírgula, ponto decimal, coluna Identificador)", () => {
  const csv = `Data,Valor,Identificador,Descrição
02/01/2025,150.00,abc-123,Transferência recebida pelo Pix - JOAO DA SILVA - •••.456.789-••
03/01/2025,-50.00,def-456,"Transferência enviada pelo Pix - MARIA, SOUZA"
04/01/2025,-12.90,ghi-789,Tarifa de manutenção`;
  assert.equal(detectDelimiter(csv), ",");
  const r = parseTableStatement(parseCSV(csv, ","), "csv");
  assert.equal(r.lines.length, 3);
  assert.deepEqual(r.lines.map((l) => [l.type, l.operation, l.amount, l.bankTransactionId]), [
    ["entrada", "pix_recebido", 150, "abc-123"],
    ["saida", "pix_enviado", 50, "def-456"],
    ["saida", "tarifa", 12.9, "ghi-789"],
  ]);
  assert.match(r.lines[1].description, /MARIA, SOUZA/);
});

test("CSV ; com colunas Crédito/Débito em Windows-1252 + linhas de saldo", () => {
  const text = `Extrato Conta Corrente - Agência 4321 Conta 555-1
Data;Histórico;Docto.;Crédito (R$);Débito (R$);Saldo (R$)
01/02/2025;SALDO ANTERIOR;;;;100,00
03/02/2025;DEPÓSITO EM ESPÉCIE;1001;1.200,00;;1.300,00
04/02/2025;PAGAMENTO TÍTULO;1002;;300,00;1.000,00
05/02/2025;TARIFA BANCÁRIA;1003;;9,90;990,10`;
  const latin1 = new Uint8Array([...text].map((c) => c.charCodeAt(0)));
  const decoded = decodeText(latin1);
  assert.match(decoded, /DEPÓSITO/);
  const r = parseTableStatement(parseCSV(decoded, ";"), "csv");
  assert.equal(r.lines.length, 3);
  assert.deepEqual(r.lines.map((l) => [l.date, l.type, l.operation, l.amount, l.balance, l.bankTransactionId]), [
    ["2025-02-03", "entrada", "deposito", 1200, 1300, "1001"],
    ["2025-02-04", "saida", "pagamento", 300, 1000, "1002"],
    ["2025-02-05", "saida", "tarifa", 9.9, 990.1, "1003"],
  ]);
});

test("CSV: neutraliza fórmulas (CSV injection)", () => {
  const rows = parseCSV(`Data;Descrição;Valor\n01/01/2025;=HYPERLINK("x");10,00`, ";");
  assert.equal(rows[1][1], `'=HYPERLINK("x")`);
});

test("OFX: FITID, sinais e dados da conta", () => {
  const ofx = `OFXHEADER:100
DATA:OFXSGML
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>001<BRANCHID>1234<ACCTID>98765-4</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20250101<DTEND>20250131
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20250102100000[-3:BRT]<TRNAMT>150.00<FITID>F001<MEMO>PIX RECEBIDO JOAO</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20250103<TRNAMT>-35.90<FITID>F002<MEMO>TARIFA PACOTE</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  const r = parseOFX(ofx);
  assert.equal(r.lines.length, 2);
  assert.deepEqual(r.lines.map((l) => [l.date, l.type, l.operation, l.amount, l.bankTransactionId]), [
    ["2025-01-02", "entrada", "pix_recebido", 150, "F001"],
    ["2025-01-03", "saida", "tarifa", 35.9, "F002"],
  ]);
  assert.equal(r.account.account, "98765-4");
  assert.equal(r.periodEnd, "2025-01-31");
});

test("validação de conteúdo binário (magic bytes)", () => {
  assert.equal(sniffBinary(new TextEncoder().encode("%PDF-1.7 ...")), "pdf");
  assert.equal(sniffBinary(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2])), "zip");
  assert.equal(sniffBinary(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])), "ole");
  assert.equal(sniffBinary(new Uint8Array([0x4d, 0x5a, 0x90, 0])), "exe");
  assert.equal(sniffBinary(new TextEncoder().encode("<html><table>")), "html");
  assert.equal(looksLikeText(new Uint8Array([0x41, 0x00, 0x42])), false);
  assert.equal(looksLikeText(new TextEncoder().encode("Data;Valor\n01/01/2025;10,00")), true);
});
