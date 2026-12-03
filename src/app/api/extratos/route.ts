import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import path from "node:path";
import { db } from "@/db";
import { auditLogs, bankStatementImports, bankStatementLines, chartAccounts, entities, financialAccounts, paymentMethods, transactions, users } from "@/db/schema";
import { audit, auditRow, requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { dbErrorMessage, endOfBusinessDay, isISODate, startOfBusinessDay } from "@/lib/server-time";
import { readStored, sha256, storeFile, removeStored } from "@/lib/storage";
import { isStatementOperation, STATEMENT_OPERATIONS, type StatementOperation } from "@/lib/statements/operations";
import { MAX_STATEMENT_BYTES, parseStatementFile, StatementFileError, validateStatementFile } from "@/lib/statements/parse-file";
import { analyzeStatement, lineRows } from "@/lib/statements/service";
import type { ParsedStatement } from "@/lib/statements/types";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // OCR de PDFs digitalizados pode levar alguns minutos

const ORIGIN = "importacao_extrato";

class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly extra?: Record<string, unknown>) {
    super(message);
  }
}

function fail(e: unknown) {
  if (e instanceof HttpError) return Response.json({ error: e.message, ...(e.extra ?? {}) }, { status: e.status });
  if (e instanceof StatementFileError) return Response.json({ error: e.message }, { status: e.status });
  const known = dbErrorMessage(e);
  if (known) return Response.json({ error: known.message }, { status: known.status });
  console.error("extratos error", e);
  return Response.json({ error: "Erro inesperado ao processar o extrato." }, { status: 500 });
}

async function loadDetail(id: number, includeRaw = false) {
  const [imp] = await db.select().from(bankStatementImports).where(eq(bankStatementImports.id, id)).limit(1);
  if (!imp) return null;
  const [lines, acc, us] = await Promise.all([
    db.select().from(bankStatementLines).where(eq(bankStatementLines.importId, id)).orderBy(asc(bankStatementLines.date), asc(bankStatementLines.lineNumber)),
    db.select().from(financialAccounts).where(eq(financialAccounts.id, imp.financialAccountId)).limit(1),
    db.select({ id: users.id, name: users.name }).from(users),
  ]);
  const uMap = new Map(us.map((u) => [u.id, u.name]));
  return {
    import: {
      ...imp,
      warnings: imp.warnings ? (JSON.parse(imp.warnings) as string[]) : [],
      accountName: acc[0]?.name ?? "—",
      accountNumber: acc[0]?.accountNumber ?? null,
      accountAgency: acc[0]?.agency ?? null,
      createdByName: uMap.get(imp.createdBy) ?? "—",
      confirmedByName: imp.confirmedBy ? uMap.get(imp.confirmedBy) ?? "—" : null,
      fileUrl: `/api/extratos/arquivo?id=${imp.id}`,
    },
    // Texto bruto/descrição original (podem conter CPF sem máscara) só para administradores.
    lines: lines.map(({ rawText, originalDescription, dedupKey: _k, ...l }) => ({
      ...l,
      ...(includeRaw ? { rawText, originalDescription } : {}),
      amountNum: Number(l.amount),
      balanceNum: l.balance === null ? null : Number(l.balance),
    })),
  };
}

/* ------------------------------------------------------------------ */
/* GET: histórico / detalhes                                          */
/* ------------------------------------------------------------------ */
export async function GET(req: Request) {
  const me = await requirePermission("statement.view");
  if (me instanceof Response) return me;
  const url = new URL(req.url);
  const id = Number(url.searchParams.get("id"));
  if (id) {
    const d = await loadDetail(id, can(me, "audit.view"));
    return d ? Response.json(d) : Response.json({ error: "Importação não encontrada." }, { status: 404 });
  }
  const conds = [];
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (isISODate(from)) conds.push(gte(bankStatementImports.createdAt, startOfBusinessDay(from)));
  if (isISODate(to)) conds.push(lte(bankStatementImports.createdAt, endOfBusinessDay(to)));
  if (url.searchParams.get("accountId")) conds.push(eq(bankStatementImports.financialAccountId, Number(url.searchParams.get("accountId"))));
  if (url.searchParams.get("status")) conds.push(eq(bankStatementImports.status, String(url.searchParams.get("status"))));
  if (url.searchParams.get("userId")) conds.push(eq(bankStatementImports.createdBy, Number(url.searchParams.get("userId"))));
  const rows = await db.select().from(bankStatementImports).where(conds.length ? and(...conds) : undefined).orderBy(desc(bankStatementImports.createdAt)).limit(500);
  const [accs, us] = await Promise.all([db.select({ id: financialAccounts.id, name: financialAccounts.name }).from(financialAccounts), db.select({ id: users.id, name: users.name }).from(users)]);
  const aMap = new Map(accs.map((a) => [a.id, a.name]));
  const uMap = new Map(us.map((u) => [u.id, u.name]));
  return Response.json({
    imports: rows.map((r) => ({
      ...r,
      warnings: r.warnings ? (JSON.parse(r.warnings) as string[]) : [],
      accountName: aMap.get(r.financialAccountId) ?? "—",
      createdByName: uMap.get(r.createdBy) ?? "—",
      confirmedByName: r.confirmedBy ? uMap.get(r.confirmedBy) ?? "—" : null,
    })),
  });
}

/* ------------------------------------------------------------------ */
/* Processamento (upload e nova tentativa)                             */
/* ------------------------------------------------------------------ */
async function processImport(importId: number, accountId: number, buf: Buffer, format: Parameters<typeof parseStatementFile>[1], userId: number, forceOcr: boolean) {
  let parsed: ParsedStatement;
  try {
    parsed = await parseStatementFile(buf, format, { forceOcr });
  } catch (e) {
    const message = e instanceof StatementFileError ? e.message : "Falha inesperada na leitura do arquivo.";
    if (!(e instanceof StatementFileError)) console.error("statement parse error", e);
    await db.update(bankStatementImports).set({ status: "erro", errorMessage: message, attempts: sql`${bankStatementImports.attempts} + 1` }).where(eq(bankStatementImports.id, importId));
    await audit(userId, "statement_parse_error", "bank_statement_imports", importId, null, { message });
    return;
  }
  if (parsed.lines.length === 0) {
    const message = parsed.warnings[0] ?? "Nenhuma movimentação identificada no arquivo.";
    await db.update(bankStatementImports).set({ status: "erro", errorMessage: message, parseMethod: parsed.method, warnings: JSON.stringify(parsed.warnings), attempts: sql`${bankStatementImports.attempts} + 1` }).where(eq(bankStatementImports.id, importId));
    await audit(userId, "statement_parse_error", "bank_statement_imports", importId, null, { message });
    return;
  }
  const analyzed = await analyzeStatement(accountId, parsed, importId);
  const warnings = [...parsed.warnings];
  if (parsed.lines.length > analyzed.length) warnings.push(`Arquivo com ${parsed.lines.length} linhas; apenas as primeiras ${analyzed.length} foram carregadas.`);

  // Conta detectada no arquivo diferente da conta escolhida?
  const [acc] = await db.select().from(financialAccounts).where(eq(financialAccounts.id, accountId)).limit(1);
  // Compara só os dígitos, sem zeros à esquerda; tolera ausência do dígito verificador.
  const norm = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").replace(/^0+/, "");
  const detected = norm(parsed.account.account);
  const registered = norm(acc?.accountNumber);
  const sameAccount = !!detected && !!registered && (detected === registered || detected.startsWith(registered) || registered.startsWith(detected));
  if (detected && acc?.accountNumber && /\d/.test(acc.accountNumber) && !sameAccount) {
    warnings.push(`A conta identificada no arquivo (${parsed.account.account}) difere da conta selecionada (${acc.accountNumber}). Confira antes de confirmar.`);
  }

  await db.transaction(async (tx) => {
    await tx.delete(bankStatementLines).where(eq(bankStatementLines.importId, importId));
    const rows = lineRows(importId, analyzed);
    for (let i = 0; i < rows.length; i += 400) await tx.insert(bankStatementLines).values(rows.slice(i, i + 400));
    await tx
      .update(bankStatementImports)
      .set({
        status: "em_revisao",
        errorMessage: null,
        parseMethod: parsed.method,
        warnings: JSON.stringify(warnings),
        attempts: sql`${bankStatementImports.attempts} + 1`,
        detectedBank: parsed.account.bank?.slice(0, 120) ?? null,
        detectedAgency: parsed.account.agency?.slice(0, 40) ?? null,
        detectedAccount: parsed.account.account?.slice(0, 60) ?? null,
        periodStart: parsed.periodStart ?? analyzed.map((l) => l.date).sort()[0] ?? null,
        periodEnd: parsed.periodEnd ?? analyzed.map((l) => l.date).sort().at(-1) ?? null,
        totalDetected: analyzed.length,
        totalDuplicates: analyzed.filter((l) => l.status === "duplicada").length,
        totalImported: 0,
        totalIgnored: 0,
      })
      .where(eq(bankStatementImports.id, importId));
    await tx.insert(auditLogs).values(auditRow(userId, "statement_parsed", "bank_statement_imports", importId, null, { lines: analyzed.length, duplicates: analyzed.filter((l) => l.status === "duplicada").length, method: parsed.method }));
  });
}

export async function POST(req: Request) {
  const me = await requirePermission("statement.import");
  if (me instanceof Response) return me;
  try {
    const len = Number(req.headers.get("content-length") ?? 0);
    if (len > MAX_STATEMENT_BYTES + 1024 * 1024) throw new HttpError(413, `Arquivo maior que ${Math.round(MAX_STATEMENT_BYTES / 1024 / 1024)} MB.`);
    const form = await req.formData().catch(() => null);
    if (!form) throw new HttpError(400, "Envie o arquivo em formulário multipart.");
    const file = form.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Nenhum arquivo enviado.");
    const accountId = Number(form.get("financialAccountId"));
    const entityId = form.get("entityId") ? Number(form.get("entityId")) : null;
    if (!accountId) throw new HttpError(400, "Selecione a conta bancária do extrato.");
    const [acc] = await db.select().from(financialAccounts).where(eq(financialAccounts.id, accountId)).limit(1);
    if (!acc || !acc.active) throw new HttpError(400, "Conta bancária inválida ou inativa.");
    if (acc.type === "caixa") throw new HttpError(400, "Extratos bancários devem ser importados em uma conta bancária (não em conta caixa).");
    if (entityId) {
      const [ent] = await db.select({ id: entities.id }).from(entities).where(eq(entities.id, entityId)).limit(1);
      if (!ent) throw new HttpError(400, "Entidade inválida.");
    }
    if (file.size > MAX_STATEMENT_BYTES) throw new HttpError(413, `Arquivo maior que ${Math.round(MAX_STATEMENT_BYTES / 1024 / 1024)} MB.`);
    const buf = Buffer.from(await file.arrayBuffer());
    const fileName = path.basename(file.name || "extrato").slice(0, 255);
    const format = validateStatementFile(fileName, buf);
    const fileHash = sha256(buf);
    const storedPath = await storeFile("extratos", buf, format);

    let importId: number;
    try {
      const [imp] = await db
        .insert(bankStatementImports)
        .values({ financialAccountId: accountId, entityId, fileName, storedPath, fileFormat: format, fileSize: buf.length, fileHash, status: "processando", createdBy: me.id, createdAt: new Date() })
        .returning({ id: bankStatementImports.id });
      importId = imp.id;
    } catch (e) {
      await removeStored(storedPath);
      throw e;
    }
    await audit(me.id, "statement_upload", "bank_statement_imports", importId, null, { fileName, size: buf.length, format, accountId });

    await processImport(importId, accountId, buf, format, me.id, form.get("forceOcr") === "true");

    // Mesmo arquivo já importado nesta conta? Aviso persistido na importação.
    const previous = await db
      .select({ id: bankStatementImports.id })
      .from(bankStatementImports)
      .where(and(eq(bankStatementImports.fileHash, fileHash), eq(bankStatementImports.financialAccountId, accountId), inArray(bankStatementImports.status, ["concluida", "concluida_inconsistencias"])))
      .limit(1);
    if (previous[0]) {
      const [cur] = await db.select({ warnings: bankStatementImports.warnings }).from(bankStatementImports).where(eq(bankStatementImports.id, importId)).limit(1);
      const list = cur?.warnings ? (JSON.parse(cur.warnings) as string[]) : [];
      list.unshift(`Este mesmo arquivo já foi importado nesta conta (importação #${previous[0].id}). As movimentações já existentes foram marcadas como duplicadas.`);
      await db.update(bankStatementImports).set({ warnings: JSON.stringify(list) }).where(eq(bankStatementImports.id, importId));
    }
    const detail = await loadDetail(importId, can(me, "audit.view"));
    return Response.json(detail, { status: detail?.import.status === "erro" ? 422 : 200 });
  } catch (e) {
    return fail(e);
  }
}

/* ------------------------------------------------------------------ */
/* PUT: confirmar, cancelar ou tentar novamente                       */
/* ------------------------------------------------------------------ */
type Decision = { id: number; action: "importar" | "ignorar"; description?: string; type?: "entrada" | "saida"; operation?: string; chartAccountId?: number | null; confirmDuplicate?: boolean };

export async function PUT(req: Request) {
  const me = await requirePermission("statement.import");
  if (me instanceof Response) return me;
  const url = new URL(req.url);
  const id = Number(url.searchParams.get("id"));
  const action = url.searchParams.get("action");
  if (!id) return Response.json({ error: "ID inválido" }, { status: 400 });
  const body = await req.json().catch(() => ({}));

  try {
    const [imp] = await db.select().from(bankStatementImports).where(eq(bankStatementImports.id, id)).limit(1);
    if (!imp) throw new HttpError(404, "Importação não encontrada.");

    if (action === "cancel") {
      if (!["em_revisao", "erro", "processando"].includes(imp.status)) throw new HttpError(409, "Somente importações não confirmadas podem ser canceladas.");
      await db.update(bankStatementImports).set({ status: "cancelada" }).where(and(eq(bankStatementImports.id, id), inArray(bankStatementImports.status, ["em_revisao", "erro", "processando"])));
      await audit(me.id, "statement_cancel", "bank_statement_imports", id, { status: imp.status }, { status: "cancelada" });
      return Response.json(await loadDetail(id, can(me, "audit.view")));
    }

    if (action === "retry") {
      if (!["erro", "em_revisao", "processando"].includes(imp.status)) throw new HttpError(409, "Somente importações com erro ou em conferência podem ser reprocessadas.");
      let accountId = imp.financialAccountId;
      if (body.financialAccountId && Number(body.financialAccountId) !== accountId) {
        const [acc] = await db.select().from(financialAccounts).where(eq(financialAccounts.id, Number(body.financialAccountId))).limit(1);
        if (!acc || !acc.active || acc.type === "caixa") throw new HttpError(400, "Conta bancária inválida.");
        accountId = acc.id;
        await db.update(bankStatementImports).set({ financialAccountId: accountId }).where(eq(bankStatementImports.id, id));
      }
      const buf = await readStored(imp.storedPath).catch(() => null);
      if (!buf) throw new HttpError(410, "Arquivo original não encontrado no armazenamento.");
      await db.update(bankStatementImports).set({ status: "processando" }).where(eq(bankStatementImports.id, id));
      await audit(me.id, "statement_retry", "bank_statement_imports", id, { status: imp.status, attempts: imp.attempts }, { forceOcr: body.forceOcr === true, accountId });
      await processImport(id, accountId, buf, imp.fileFormat as never, me.id, body.forceOcr === true);
      const detail = await loadDetail(id, can(me, "audit.view"));
      return Response.json(detail, { status: detail?.import.status === "erro" ? 422 : 200 });
    }

    if (action !== "confirm") throw new HttpError(400, "Ação inválida.");

    // ---------- confirmação ----------
    const decisions: Decision[] = Array.isArray(body.lines) ? body.lines : [];
    const entityId = body.entityId ? Number(body.entityId) : imp.entityId;
    const [charts, methods] = await Promise.all([db.select().from(chartAccounts), db.select().from(paymentMethods)]);
    const chartMap = new Map(charts.map((c) => [c.id, c]));
    const methodFor = (op: StatementOperation): number | null => {
      const re = op.startsWith("pix") ? /pix/i : op.startsWith("transferencia") ? /transfer/i : op === "pagamento" ? /boleto/i : null;
      return re ? methods.find((m) => m.active && re.test(m.name))?.id ?? null : null;
    };

    // Validação completa antes de gravar qualquer coisa
    const seen = new Set<number>();
    for (const d of decisions) {
      if (!Number.isInteger(d.id) || seen.has(d.id)) throw new HttpError(400, "Linhas inválidas ou repetidas na confirmação.");
      seen.add(d.id);
      if (d.action !== "importar" && d.action !== "ignorar") throw new HttpError(400, `Ação inválida na linha ${d.id}.`);
      if (d.action !== "importar") continue;
      if (d.type && d.type !== "entrada" && d.type !== "saida") throw new HttpError(400, `Tipo inválido na linha ${d.id}.`);
      if (d.operation && !isStatementOperation(d.operation)) throw new HttpError(400, `Operação inválida na linha ${d.id}.`);
      if (d.description !== undefined && (typeof d.description !== "string" || !d.description.trim() || d.description.length > 500)) throw new HttpError(400, `Descrição inválida na linha ${d.id} (1 a 500 caracteres).`);
    }

    const result = await db.transaction(async (tx) => {
      // Bloqueio da importação: impede duas confirmações simultâneas.
      const [locked] = await tx.select().from(bankStatementImports).where(eq(bankStatementImports.id, id)).for("update");
      if (locked.status !== "em_revisao") throw new HttpError(409, "Esta importação já foi confirmada, cancelada ou não está em conferência.");
      const lines = await tx.select().from(bankStatementLines).where(eq(bankStatementLines.importId, id));
      const lineMap = new Map(lines.map((l) => [l.id, l]));
      for (const d of decisions) if (!lineMap.has(d.id)) throw new HttpError(400, `Linha ${d.id} não pertence a esta importação.`);
      const decisionMap = new Map(decisions.map((d) => [d.id, d]));

      let imported = 0;
      const lateDuplicates: number[] = [];
      for (const line of lines) {
        const d = decisionMap.get(line.id);
        const flaggedDuplicate = line.status === "duplicada";
        if (!d || d.action === "ignorar") {
          await tx.update(bankStatementLines).set({ status: flaggedDuplicate ? "duplicada" : "ignorada" }).where(eq(bankStatementLines.id, line.id));
          continue;
        }
        if (flaggedDuplicate && d.confirmDuplicate !== true) {
          throw new HttpError(400, `A linha de ${line.date.split("-").reverse().join("/")} (${line.description.slice(0, 40)}) é uma possível duplicidade. Confirme explicitamente para importá-la.`, { lineId: line.id });
        }
        const type = d.type ?? (line.type as "entrada" | "saida");
        let operation = (d.operation ?? line.operation) as StatementOperation;
        if (STATEMENT_OPERATIONS[operation].type !== type) operation = type === "entrada" ? "outros_creditos" : "outros_debitos";
        const chartId = d.chartAccountId === undefined ? line.chartAccountId : d.chartAccountId;
        if (chartId) {
          const ch = chartMap.get(chartId);
          if (!ch || ch.type !== (type === "entrada" ? "receita" : "despesa")) throw new HttpError(400, `Categoria incompatível com o tipo na linha de ${line.date.split("-").reverse().join("/")}.`);
        }
        const description = (d.description ?? line.description).trim();
        // Duplicidade confirmada pelo usuário recebe chave própria (rastreável); demais usam a chave do extrato.
        const dedupKey = flaggedDuplicate ? `${line.dedupKey}:forcada:${line.id}`.slice(0, 100) : line.dedupKey;
        const inserted = await tx
          .insert(transactions)
          .values({
            date: line.date,
            type,
            entityId: entityId || null,
            groupId: chartId ? chartMap.get(chartId)?.groupId ?? null : null,
            chartAccountId: chartId || null,
            description,
            amount: line.amount,
            paymentMethodId: methodFor(operation),
            financialAccountId: locked.financialAccountId,
            documentNumber: line.bankTransactionId?.slice(0, 80) ?? null,
            attachmentUrl: `/api/extratos/arquivo?id=${id}`,
            notes: `IMPORTAÇÃO DE EXTRATO BANCÁRIO — arquivo "${locked.fileName}" (importação #${id}, linha ${line.lineNumber})${line.counterpart ? ` · ${type === "entrada" ? "Pagador" : "Favorecido"}: ${line.counterpart}` : ""}`,
            status: "ativo",
            createdBy: me.id,
            createdAt: new Date(),
            updatedAt: new Date(),
            origin: ORIGIN,
            originRefId: id,
            externalId: line.bankTransactionId,
            dedupKey,
          })
          .onConflictDoNothing({ target: transactions.dedupKey, where: sql`${transactions.dedupKey} is not null` })
          .returning({ id: transactions.id });
        if (!inserted[0]) {
          // Outra importação gravou a mesma movimentação durante a conferência: nunca duplicar em silêncio.
          const [other] = await tx.select({ id: transactions.id }).from(transactions).where(eq(transactions.dedupKey, dedupKey)).limit(1);
          await tx.update(bankStatementLines).set({ status: "duplicada", duplicateReason: `Importada por outra operação durante a conferência (lançamento #${other?.id ?? "?"}).`, duplicateOfTransactionId: other?.id ?? null }).where(eq(bankStatementLines.id, line.id));
          lateDuplicates.push(line.id);
          continue;
        }
        await tx.update(bankStatementLines).set({ status: "importada", transactionId: inserted[0].id, description, type, operation, chartAccountId: chartId || null }).where(eq(bankStatementLines.id, line.id));
        imported++;
      }

      const final = await tx.select({ status: bankStatementLines.status, duplicateReason: bankStatementLines.duplicateReason }).from(bankStatementLines).where(eq(bankStatementLines.importId, id));
      const totalDuplicates = final.filter((l) => l.duplicateReason).length;
      const totalIgnored = final.filter((l) => l.status === "ignorada").length;
      const warnings = locked.warnings ? (JSON.parse(locked.warnings) as string[]) : [];
      const status = totalDuplicates > 0 || warnings.length > 0 ? "concluida_inconsistencias" : "concluida";
      await tx.update(bankStatementImports).set({ status, totalImported: imported, totalIgnored, totalDuplicates, totalDetected: final.length, confirmedBy: me.id, confirmedAt: new Date(), entityId: entityId || null }).where(eq(bankStatementImports.id, id));
      await tx.insert(auditLogs).values(auditRow(me.id, "statement_confirm", "bank_statement_imports", id, { status: "em_revisao" }, { status, imported, ignored: totalIgnored, duplicates: totalDuplicates, lateDuplicates }));
      return { imported, lateDuplicates };
    });

    const detail = await loadDetail(id, can(me, "audit.view"));
    return Response.json({ ...detail, result });
  } catch (e) {
    return fail(e);
  }
}
