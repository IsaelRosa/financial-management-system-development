import { and, asc, desc, eq, gte, inArray, lte, max, sql } from "drizzle-orm";
import path from "node:path";
import { db } from "@/db";
import {
  auditLogs,
  cashClosings,
  cashMovementAttachments,
  cashMovements,
  cashSessions,
  chartAccounts,
  contacts,
  financialAccounts,
  paymentMethods,
  transactions,
  users,
} from "@/db/schema";
import { auditRow, getSessionUser, type SessionUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { accountBalances } from "@/lib/finance";
import { businessToday, dbErrorMessage, isISODate, parseMoney } from "@/lib/server-time";
import { detectReceiptType, MAX_RECEIPT_BYTES, removeStored, sha256, storeFile } from "@/lib/storage";
import { CASH_OPERATIONS, closingDifference, isCashMethodName, isCashOperation, MIN_JUSTIFICATION, summarizeCash, type CashType } from "@/lib/cash-rules";

export const dynamic = "force-dynamic";

class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly extra?: Record<string, unknown>) {
    super(message);
  }
}

function fail(e: unknown) {
  if (e instanceof HttpError) return Response.json({ error: e.message, ...(e.extra ?? {}) }, { status: e.status });
  const known = dbErrorMessage(e);
  if (known) return Response.json({ error: known.message }, { status: known.status });
  console.error("caixa error", e);
  return Response.json({ error: "Erro inesperado no caixa." }, { status: 500 });
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type SessionRow = typeof cashSessions.$inferSelect;
type MovementRow = typeof cashMovements.$inferSelect;

const fmtBR = (iso: string) => iso.split("-").reverse().join("/");

/* ------------------------------------------------------------------ */
/* Leitura                                                            */
/* ------------------------------------------------------------------ */

async function namesMap() {
  const us = await db.select({ id: users.id, name: users.name }).from(users);
  return new Map(us.map((u) => [u.id, u.name]));
}

function sessionSummary(s: SessionRow, movs: MovementRow[]) {
  if (s.status === "fechado" && s.expectedBalance !== null) {
    // Fechado: usa o snapshot imutável gravado no fechamento.
    return {
      opening: Number(s.openingBalance),
      totalIn: Number(s.totalIn),
      totalOut: Number(s.totalOut),
      cashIn: Number(s.cashIn),
      cashOut: Number(s.cashOut),
      otherIn: Number(s.totalIn) - Number(s.cashIn),
      otherOut: Number(s.totalOut) - Number(s.cashOut),
      expected: Number(s.expectedBalance),
      count: s.movementCount ?? 0,
    };
  }
  return summarizeCash(s.openingBalance, movs.map((m) => ({ type: m.type, amount: m.amount, isCash: m.isCash, afterClosing: m.afterClosing })));
}

async function sessionView(me: SessionUser, s: SessionRow) {
  const viewAll = can(me, "cash.view_all");
  const all = await db.select().from(cashMovements).where(eq(cashMovements.sessionId, s.id)).orderBy(desc(cashMovements.createdAt), desc(cashMovements.id));
  const visible = viewAll ? all : all.filter((m) => m.createdBy === me.id);
  const ids = visible.map((m) => m.id);
  const [atts, names, methods, charts, accs] = await Promise.all([
    ids.length ? db.select().from(cashMovementAttachments).where(inArray(cashMovementAttachments.movementId, ids)) : [],
    namesMap(),
    db.select({ id: paymentMethods.id, name: paymentMethods.name }).from(paymentMethods),
    db.select({ id: chartAccounts.id, name: chartAccounts.name }).from(chartAccounts),
    db.select({ id: financialAccounts.id, name: financialAccounts.name }).from(financialAccounts),
  ]);
  const mMap = new Map(methods.map((m) => [m.id, m.name]));
  const cMap = new Map(charts.map((c) => [c.id, c.name]));
  const aMap = new Map(accs.map((a) => [a.id, a.name]));
  const adjustedBy = new Map<number, number[]>();
  for (const m of all) if (m.adjustsMovementId) adjustedBy.set(m.adjustsMovementId, [...(adjustedBy.get(m.adjustsMovementId) ?? []), m.id]);

  const movements = visible.map((m) => ({
    ...m,
    amountNum: Number(m.amount),
    operationLabel: isCashOperation(m.operation) ? CASH_OPERATIONS[m.operation].label : m.operation,
    createdByName: names.get(m.createdBy) ?? "—",
    methodName: m.paymentMethodId ? mMap.get(m.paymentMethodId) ?? "—" : "Dinheiro",
    chartName: m.chartAccountId ? cMap.get(m.chartAccountId) ?? null : null,
    accountName: aMap.get(m.financialAccountId) ?? "—",
    adjustedBy: adjustedBy.get(m.id) ?? [],
    attachments: atts.filter((a) => a.movementId === m.id).map((a) => ({ id: a.id, fileName: a.fileName, mimeType: a.mimeType, sizeBytes: a.sizeBytes, createdAt: a.createdAt, url: `/api/caixa/anexo?id=${a.id}` })),
    canAttach: s.status === "aberto" ? m.createdBy === me.id || can(me, "cash.adjust") : can(me, "cash.adjust"),
  }));

  const byUserMap = new Map<number, { userId: number; name: string; count: number; totalIn: number; totalOut: number; lastAt: Date | null }>();
  if (viewAll) {
    for (const m of all) {
      const u = byUserMap.get(m.createdBy) ?? { userId: m.createdBy, name: names.get(m.createdBy) ?? "—", count: 0, totalIn: 0, totalOut: 0, lastAt: null };
      u.count++;
      if (m.type === "entrada") u.totalIn = Math.round((u.totalIn + Number(m.amount)) * 100) / 100;
      else u.totalOut = Math.round((u.totalOut + Number(m.amount)) * 100) / 100;
      if (!u.lastAt || m.createdAt > u.lastAt) u.lastAt = m.createdAt;
      byUserMap.set(m.createdBy, u);
    }
  }
  const own = summarizeCash(0, all.filter((m) => m.createdBy === me.id).map((m) => ({ type: m.type, amount: m.amount, isCash: m.isCash, afterClosing: m.afterClosing })));

  return {
    session: {
      id: s.id,
      financialAccountId: s.financialAccountId,
      accountName: aMap.get(s.financialAccountId) ?? "—",
      businessDate: s.businessDate,
      status: s.status,
      openedAt: s.openedAt,
      openedByName: names.get(s.openedBy) ?? "—",
      openingNotes: s.openingNotes,
      closedAt: s.closedAt,
      closedByName: s.closedBy ? names.get(s.closedBy) ?? "—" : null,
      version: s.version,
      isToday: s.businessDate === businessToday(),
      ...(viewAll
        ? {
            openingBalance: Number(s.openingBalance),
            systemBalanceAtOpening: s.systemBalanceAtOpening === null ? null : Number(s.systemBalanceAtOpening),
            countedValue: s.countedValue === null ? null : Number(s.countedValue),
            difference: s.difference === null ? null : Number(s.difference),
            closingNotes: s.closingNotes,
            differenceJustification: s.differenceJustification,
          }
        : {}),
    },
    summary: viewAll ? sessionSummary(s, all) : null,
    ownSummary: { count: own.count, totalIn: own.totalIn, totalOut: own.totalOut },
    adjustmentsAfterClosing: viewAll ? all.filter((m) => m.afterClosing).map((m) => ({ id: m.id, type: m.type, amount: Number(m.amount), description: m.description, justification: m.justification, createdAt: m.createdAt, createdByName: names.get(m.createdBy) ?? "—" })) : [],
    byUser: [...byUserMap.values()].sort((a, b) => b.count - a.count),
    movements,
  };
}

function permissionsOf(me: SessionUser) {
  return {
    open: can(me, "cash.open"),
    close: can(me, "cash.close"),
    adjust: can(me, "cash.adjust"),
    viewAll: can(me, "cash.view_all"),
    registerIn: can(me, "cash.register_in"),
    registerOut: can(me, "cash.register_out"),
    attach: can(me, "cash.attach"),
  };
}

export async function GET(req: Request) {
  const me = await getSessionUser();
  if (!me) return Response.json({ error: "Não autenticado" }, { status: 401 });
  if (!can(me, "cash.view_own")) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const url = new URL(req.url);
  const view = url.searchParams.get("view") ?? "current";
  try {
    const [caixaAccounts, otherAccounts, methods] = await Promise.all([
      db.select({ id: financialAccounts.id, name: financialAccounts.name }).from(financialAccounts).where(and(eq(financialAccounts.type, "caixa"), eq(financialAccounts.active, true))).orderBy(asc(financialAccounts.name)),
      db.select({ id: financialAccounts.id, name: financialAccounts.name, type: financialAccounts.type }).from(financialAccounts).where(and(sql`${financialAccounts.type} <> 'caixa'`, eq(financialAccounts.active, true))).orderBy(asc(financialAccounts.name)),
      db.select({ id: paymentMethods.id, name: paymentMethods.name }).from(paymentMethods).where(eq(paymentMethods.active, true)).orderBy(asc(paymentMethods.name)),
    ]);
    const base = { today: businessToday(), permissions: permissionsOf(me), caixaAccounts, otherAccounts, paymentMethods: methods.map((m) => ({ ...m, isCash: isCashMethodName(m.name) })) };

    if (view === "session") {
      const id = Number(url.searchParams.get("id"));
      const [s] = await db.select().from(cashSessions).where(eq(cashSessions.id, id)).limit(1);
      if (!s) throw new HttpError(404, "Sessão de caixa não encontrada.");
      return Response.json({ ...base, ...(await sessionView(me, s)) });
    }

    if (view === "history") {
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      const conds = [];
      if (isISODate(from)) conds.push(gte(cashSessions.businessDate, from));
      if (isISODate(to)) conds.push(lte(cashSessions.businessDate, to));
      if (url.searchParams.get("accountId")) conds.push(eq(cashSessions.financialAccountId, Number(url.searchParams.get("accountId"))));
      if (url.searchParams.get("status")) conds.push(eq(cashSessions.status, String(url.searchParams.get("status"))));
      const sessions = await db.select().from(cashSessions).where(conds.length ? and(...conds) : undefined).orderBy(desc(cashSessions.businessDate), desc(cashSessions.id)).limit(400);
      const ids = sessions.map((s) => s.id);
      const movs = ids.length ? await db.select().from(cashMovements).where(inArray(cashMovements.sessionId, ids)) : [];
      const names = await namesMap();
      const accName = new Map(caixaAccounts.map((a) => [a.id, a.name]));
      const viewAll = can(me, "cash.view_all");
      if (!viewAll) {
        // Operacional: apenas as próprias movimentações.
        const mine = movs.filter((m) => m.createdBy === me.id);
        const sMap = new Map(sessions.map((s) => [s.id, s]));
        return Response.json({
          ...base,
          sessions: [],
          myMovements: mine
            .sort((a, b) => +b.createdAt - +a.createdAt)
            .map((m) => ({ id: m.id, sessionId: m.sessionId, businessDate: sMap.get(m.sessionId)?.businessDate, sessionStatus: sMap.get(m.sessionId)?.status, type: m.type, operationLabel: isCashOperation(m.operation) ? CASH_OPERATIONS[m.operation].label : m.operation, description: m.description, amountNum: Number(m.amount), createdAt: m.createdAt, kind: m.kind })),
        });
      }
      return Response.json({
        ...base,
        sessions: sessions.map((s) => {
          const own = movs.filter((m) => m.sessionId === s.id);
          return {
            id: s.id,
            businessDate: s.businessDate,
            status: s.status,
            accountName: accName.get(s.financialAccountId) ?? "—",
            openedByName: names.get(s.openedBy) ?? "—",
            openedAt: s.openedAt,
            closedByName: s.closedBy ? names.get(s.closedBy) ?? "—" : null,
            closedAt: s.closedAt,
            summary: sessionSummary(s, own),
            countedValue: s.countedValue === null ? null : Number(s.countedValue),
            difference: s.difference === null ? null : Number(s.difference),
            differenceJustification: s.differenceJustification,
            adjustmentsAfterClosing: own.filter((m) => m.afterClosing).length,
          };
        }),
        myMovements: [],
      });
    }

    // view=current
    const requested = url.searchParams.get("accountId") ? Number(url.searchParams.get("accountId")) : null;
    const openSessions = await db.select().from(cashSessions).where(eq(cashSessions.status, "aberto"));
    const accountId = requested ?? openSessions.find((s) => caixaAccounts.some((a) => a.id === s.financialAccountId))?.financialAccountId ?? caixaAccounts[0]?.id ?? null;
    if (!accountId) return Response.json({ ...base, accountId: null, openSessions: [], current: null });
    const [current] = await db.select().from(cashSessions).where(eq(cashSessions.financialAccountId, accountId)).orderBy(desc(cashSessions.businessDate), desc(cashSessions.id)).limit(1);

    let suggestion: { lastCounted: number | null; systemBalance: number | null } | null = null;
    if (can(me, "cash.open")) {
      const [lastClosed] = await db.select().from(cashSessions).where(and(eq(cashSessions.financialAccountId, accountId), eq(cashSessions.status, "fechado"))).orderBy(desc(cashSessions.businessDate)).limit(1);
      const bal = (await accountBalances()).find((a) => a.id === accountId)?.balance ?? null;
      suggestion = { lastCounted: lastClosed?.countedValue ? Number(lastClosed.countedValue) : null, systemBalance: bal === null ? null : Math.round(bal * 100) / 100 };
    }
    return Response.json({
      ...base,
      accountId,
      openSessions: openSessions.map((s) => ({ id: s.id, financialAccountId: s.financialAccountId, businessDate: s.businessDate })),
      suggestion,
      current: current ? await sessionView(me, current) : null,
      serverTime: new Date().toISOString(),
    });
  } catch (e) {
    return fail(e);
  }
}

/* ------------------------------------------------------------------ */
/* Escrita                                                            */
/* ------------------------------------------------------------------ */

async function readPayload(req: Request): Promise<{ data: Record<string, unknown>; files: File[] }> {
  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("multipart/form-data")) {
    const len = Number(req.headers.get("content-length") ?? 0);
    if (len > 5 * MAX_RECEIPT_BYTES + 1024 * 1024) throw new HttpError(413, "Comprovantes excedem o tamanho máximo.");
    const form = await req.formData();
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(String(form.get("data") ?? "{}"));
    } catch {
      throw new HttpError(400, "Dados inválidos.");
    }
    const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    return { data, files };
  }
  return { data: await req.json().catch(() => ({})), files: [] };
}

type PreparedFile = { fileName: string; storedPath: string; mimeType: string; sizeBytes: number; sha256: string };

async function prepareFiles(files: File[]): Promise<PreparedFile[]> {
  if (files.length > 5) throw new HttpError(400, "Envie no máximo 5 comprovantes por vez.");
  const out: PreparedFile[] = [];
  try {
    for (const f of files) {
      if (f.size > MAX_RECEIPT_BYTES) throw new HttpError(413, `O comprovante "${f.name}" excede 5 MB.`);
      const buf = Buffer.from(await f.arrayBuffer());
      const kind = detectReceiptType(buf);
      if (!kind) throw new HttpError(400, `O comprovante "${f.name}" não é PDF, PNG, JPG ou WebP válido.`);
      const storedPath = await storeFile("comprovantes", buf, kind.ext);
      out.push({ fileName: path.basename(f.name || `comprovante.${kind.ext}`).slice(0, 255), storedPath, mimeType: kind.mime, sizeBytes: buf.length, sha256: sha256(buf) });
    }
  } catch (e) {
    await Promise.all(out.map((p) => removeStored(p.storedPath)));
    throw e;
  }
  return out;
}

const str = (v: unknown, maxLen: number) => (typeof v === "string" ? v.trim().slice(0, maxLen) : "");

type MovementInput = {
  type: CashType;
  operation: string;
  description: string;
  amount: number;
  paymentMethodId: number | null;
  isCash: boolean;
  financialAccountId: number;
  chartAccountId: number | null;
  contactId: number | null;
  notes: string | null;
};

/** Validação completa dos dados da movimentação (backend é a fonte da verdade). */
async function validateMovement(data: Record<string, unknown>, session: SessionRow, opts: { allowAdjustOps: boolean; fallbackAccountId?: number }): Promise<MovementInput> {
  const type = data.type;
  if (type !== "entrada" && type !== "saida") throw new HttpError(400, "Informe o tipo: entrada ou saída.");
  const operation = String(data.operation ?? "");
  if (!isCashOperation(operation) || CASH_OPERATIONS[operation].type !== type) throw new HttpError(400, "Categoria da movimentação inválida para o tipo informado.");
  if (operation.startsWith("ajuste_") && !opts.allowAdjustOps) throw new HttpError(403, "Operações de ajuste são exclusivas do administrador.");
  const description = str(data.description, 300);
  if (description.length < 3) throw new HttpError(400, "Descreva a movimentação (mínimo 3 caracteres).");
  const amount = parseMoney(data.amount);
  if (amount === null) throw new HttpError(400, "Valor inválido: informe um valor maior que zero, com até 2 casas decimais.");

  let paymentMethodId: number | null = data.paymentMethodId ? Number(data.paymentMethodId) : null;
  let isCash = true;
  if (paymentMethodId) {
    const [pm] = await db.select().from(paymentMethods).where(eq(paymentMethods.id, paymentMethodId)).limit(1);
    if (!pm || !pm.active) throw new HttpError(400, "Forma de pagamento inválida.");
    isCash = isCashMethodName(pm.name);
  } else paymentMethodId = null;

  let financialAccountId = session.financialAccountId;
  if (!isCash) {
    const dest = data.destinationAccountId ? Number(data.destinationAccountId) : opts.fallbackAccountId ?? null;
    if (!dest) throw new HttpError(400, "Para pagamentos que não são em dinheiro, informe a conta bancária de destino.");
    const [acc] = await db.select().from(financialAccounts).where(eq(financialAccounts.id, dest)).limit(1);
    if (!acc || !acc.active || acc.type === "caixa") throw new HttpError(400, "Conta de destino inválida (use uma conta bancária ativa).");
    financialAccountId = acc.id;
  }

  const chartAccountId = data.chartAccountId ? Number(data.chartAccountId) : null;
  if (chartAccountId) {
    const [ch] = await db.select().from(chartAccounts).where(eq(chartAccounts.id, chartAccountId)).limit(1);
    if (!ch || !ch.active || ch.type !== (type === "entrada" ? "receita" : "despesa")) throw new HttpError(400, "Categoria do plano de contas incompatível com o tipo.");
  }
  const contactId = data.contactId ? Number(data.contactId) : null;
  if (contactId) {
    const [ct] = await db.select({ id: contacts.id }).from(contacts).where(eq(contacts.id, contactId)).limit(1);
    if (!ct) throw new HttpError(400, "Cliente/contato inválido.");
  }
  return { type, operation, description, amount, paymentMethodId, isCash, financialAccountId, chartAccountId, contactId, notes: str(data.notes, 1000) || null };
}

/** Insere movimentação + lançamento financeiro vinculado + comprovantes + auditoria, na mesma transação. */
async function insertMovement(
  tx: Tx,
  me: SessionUser,
  session: SessionRow,
  input: MovementInput,
  extra: { kind: "lancamento" | "ajuste"; adjustsMovementId?: number | null; afterClosing?: boolean; justification?: string | null; transactionDate: string },
  files: PreparedFile[]
) {
  const idRes = await tx.execute(sql`select nextval(pg_get_serial_sequence('cash_movements', 'id'))::int as id`);
  const movementId = (idRes.rows[0] as { id: number }).id;
  const [acc] = await tx.select({ entityId: financialAccounts.entityId }).from(financialAccounts).where(eq(financialAccounts.id, input.financialAccountId)).limit(1);
  let groupId: number | null = null;
  if (input.chartAccountId) {
    const [ch] = await tx.select({ groupId: chartAccounts.groupId }).from(chartAccounts).where(eq(chartAccounts.id, input.chartAccountId)).limit(1);
    groupId = ch?.groupId ?? null;
  }
  const now = new Date();
  const label = extra.kind === "ajuste" ? "[AJUSTE] " : "";
  const [txRow] = await tx
    .insert(transactions)
    .values({
      date: extra.transactionDate,
      type: input.type,
      entityId: acc?.entityId ?? null,
      groupId,
      chartAccountId: input.chartAccountId,
      description: `${label}${input.description}`,
      amount: input.amount.toFixed(2),
      paymentMethodId: input.paymentMethodId,
      financialAccountId: input.financialAccountId,
      contactId: input.contactId,
      notes: `CAIXA DIÁRIO — sessão #${session.id} de ${fmtBR(session.businessDate)} · lançado por ${me.name}${extra.justification ? ` · Justificativa: ${extra.justification}` : ""}${input.notes ? ` · ${input.notes}` : ""}`.slice(0, 2000),
      status: "ativo",
      createdBy: me.id,
      createdAt: now,
      updatedAt: now,
      origin: "caixa_diario",
      originRefId: movementId,
    })
    .returning();
  const [mov] = await tx
    .insert(cashMovements)
    .values({
      id: movementId,
      sessionId: session.id,
      kind: extra.kind,
      type: input.type,
      operation: input.operation,
      description: input.description,
      chartAccountId: input.chartAccountId,
      amount: input.amount.toFixed(2),
      paymentMethodId: input.paymentMethodId,
      isCash: input.isCash,
      financialAccountId: input.financialAccountId,
      contactId: input.contactId,
      notes: input.notes,
      createdBy: me.id,
      createdAt: now,
      transactionId: txRow.id,
      adjustsMovementId: extra.adjustsMovementId ?? null,
      afterClosing: extra.afterClosing ?? false,
      justification: extra.justification ?? null,
    })
    .returning();
  if (files.length) await tx.insert(cashMovementAttachments).values(files.map((f) => ({ ...f, movementId, uploadedBy: me.id, createdAt: now })));
  await tx.insert(auditLogs).values(
    auditRow(me.id, extra.kind === "ajuste" ? "cash_adjustment" : "cash_movement_create", "cash_movements", movementId, extra.adjustsMovementId ? { adjustsMovementId: extra.adjustsMovementId } : null, { ...mov, transactionId: txRow.id, attachments: files.length }, extra.justification ?? null)
  );
  return mov;
}

export async function POST(req: Request) {
  const me = await getSessionUser();
  if (!me) return Response.json({ error: "Não autenticado" }, { status: 401 });
  const action = new URL(req.url).searchParams.get("action");
  let prepared: PreparedFile[] = [];
  try {
    /* ---------------- ABRIR CAIXA ---------------- */
    if (action === "open") {
      if (!can(me, "cash.open")) throw new HttpError(403, "Somente o administrador pode abrir o caixa.");
      const { data } = await readPayload(req);
      const accountId = Number(data.financialAccountId);
      const [acc] = await db.select().from(financialAccounts).where(eq(financialAccounts.id, accountId)).limit(1);
      if (!acc || !acc.active || acc.type !== "caixa") throw new HttpError(400, "Selecione uma conta do tipo caixa ativa.");
      const today = businessToday();
      const businessDate = data.businessDate ? String(data.businessDate) : today;
      if (!isISODate(businessDate)) throw new HttpError(400, "Data inválida.");
      if (businessDate > today) throw new HttpError(400, "Não é possível abrir o caixa em data futura.");
      const opening = parseMoney(data.openingBalance, { allowZero: true });
      if (opening === null) throw new HttpError(400, "Saldo inicial inválido (use zero ou valor positivo com até 2 casas).");
      const notes = str(data.notes, 1000) || null;
      const [{ last }] = await db.select({ last: max(cashSessions.businessDate) }).from(cashSessions).where(eq(cashSessions.financialAccountId, accountId));
      if (last && businessDate <= last) throw new HttpError(409, `Já existe sessão de caixa em ${fmtBR(last)} para esta conta. Não é permitido abrir caixa retroativo.`);
      const sys = (await accountBalances()).find((a) => a.id === accountId)?.balance ?? null;

      const created = await db.transaction(async (tx) => {
        const [s] = await tx
          .insert(cashSessions)
          .values({ financialAccountId: accountId, businessDate, status: "aberto", openingBalance: opening.toFixed(2), systemBalanceAtOpening: sys === null ? null : sys.toFixed(2), openingNotes: notes, openedBy: me.id, openedAt: new Date() })
          .returning();
        await tx.insert(auditLogs).values(auditRow(me.id, "cash_open", "cash_sessions", s.id, null, s));
        return s;
      });
      return Response.json(await sessionView(me, created));
    }

    /* ---------------- REGISTRAR MOVIMENTAÇÃO ---------------- */
    if (action === "movement") {
      const { data, files } = await readPayload(req);
      const type = data.type as CashType;
      if (type === "entrada" && !can(me, "cash.register_in")) throw new HttpError(403, "Você não tem permissão para registrar entradas.");
      if (type === "saida" && !can(me, "cash.register_out")) throw new HttpError(403, "Você não tem permissão para registrar saídas no caixa.");
      if (files.length && !can(me, "cash.attach")) throw new HttpError(403, "Sem permissão para anexar comprovantes.");
      const sessionId = Number(data.sessionId);
      const [s0] = await db.select().from(cashSessions).where(eq(cashSessions.id, sessionId)).limit(1);
      if (!s0) throw new HttpError(404, "Sessão de caixa não encontrada.");
      if (s0.status !== "aberto") throw new HttpError(409, "O caixa está FECHADO. Novos lançamentos estão bloqueados.");
      if (s0.businessDate !== businessToday() && !can(me, "cash.adjust")) {
        throw new HttpError(409, `O caixa aberto é do dia ${fmtBR(s0.businessDate)}. Solicite ao administrador o fechamento e a abertura do caixa de hoje.`);
      }
      const input = await validateMovement(data, s0, { allowAdjustOps: false });
      prepared = await prepareFiles(files);

      const mov = await db.transaction(async (tx) => {
        // FOR SHARE: vários usuários lançam em paralelo; o fechamento (FOR UPDATE) espera e vê tudo.
        const [s] = await tx.select().from(cashSessions).where(eq(cashSessions.id, sessionId)).for("share");
        if (s.status !== "aberto") throw new HttpError(409, "O caixa foi fechado. Novos lançamentos estão bloqueados.");
        if (input.type === "saida" && input.isCash && !can(me, "cash.adjust")) {
          const movs = await tx.select().from(cashMovements).where(eq(cashMovements.sessionId, s.id));
          const sum = summarizeCash(s.openingBalance, movs.map((m) => ({ type: m.type, amount: m.amount, isCash: m.isCash, afterClosing: m.afterClosing })));
          if (input.amount > sum.expected + 0.0001) throw new HttpError(409, "Saldo em dinheiro insuficiente no caixa para esta saída.");
        }
        return insertMovement(tx, me, s, input, { kind: "lancamento", transactionDate: s.businessDate }, prepared);
      });
      prepared = [];
      return Response.json({ ok: true, movementId: mov.id, createdAt: mov.createdAt });
    }

    /* ---------------- AJUSTE EXCEPCIONAL (ADMIN) ---------------- */
    if (action === "adjust") {
      if (!can(me, "cash.adjust")) throw new HttpError(403, "Somente o administrador pode realizar ajustes.");
      const { data, files } = await readPayload(req);
      const justification = str(data.justification, 2000);
      if (justification.length < MIN_JUSTIFICATION) throw new HttpError(400, `Informe a justificativa do ajuste (mínimo ${MIN_JUSTIFICATION} caracteres).`);
      const sessionId = Number(data.sessionId);
      const [s0] = await db.select().from(cashSessions).where(eq(cashSessions.id, sessionId)).limit(1);
      if (!s0) throw new HttpError(404, "Sessão de caixa não encontrada.");
      let original: MovementRow | undefined;
      if (data.adjustsMovementId) {
        [original] = await db.select().from(cashMovements).where(eq(cashMovements.id, Number(data.adjustsMovementId))).limit(1);
        if (!original || original.sessionId !== s0.id) throw new HttpError(400, "Movimentação de referência não pertence a esta sessão.");
      }
      const input = await validateMovement(data, s0, { allowAdjustOps: true, fallbackAccountId: original && !original.isCash ? original.financialAccountId : undefined });
      prepared = await prepareFiles(files);
      const mov = await db.transaction(async (tx) => {
        const [s] = await tx.select().from(cashSessions).where(eq(cashSessions.id, sessionId)).for("share");
        const after = s.status === "fechado";
        // Ajuste após fechamento é datado no dia em que é feito: não altera retroativamente o dia fechado.
        return insertMovement(tx, me, s, input, { kind: "ajuste", adjustsMovementId: original?.id ?? null, afterClosing: after, justification, transactionDate: after ? businessToday() : s.businessDate }, prepared);
      });
      prepared = [];
      return Response.json({ ok: true, movementId: mov.id });
    }

    /* ---------------- ANEXAR COMPROVANTE ---------------- */
    if (action === "attach") {
      if (!can(me, "cash.attach")) throw new HttpError(403, "Sem permissão para anexar comprovantes.");
      const { data, files } = await readPayload(req);
      if (!files.length) throw new HttpError(400, "Selecione ao menos um comprovante.");
      const [mov] = await db.select().from(cashMovements).where(eq(cashMovements.id, Number(data.movementId))).limit(1);
      if (!mov) throw new HttpError(404, "Movimentação não encontrada.");
      prepared = await prepareFiles(files);
      await db.transaction(async (tx) => {
        const [s] = await tx.select().from(cashSessions).where(eq(cashSessions.id, mov.sessionId)).for("share");
        const isAdmin = can(me, "cash.adjust");
        if (!isAdmin && (mov.createdBy !== me.id || s.status !== "aberto")) throw new HttpError(403, "Você só pode anexar comprovantes às suas movimentações enquanto o caixa estiver aberto.");
        await tx.insert(cashMovementAttachments).values(prepared.map((f) => ({ ...f, movementId: mov.id, uploadedBy: me.id, createdAt: new Date() })));
        await tx.insert(auditLogs).values(auditRow(me.id, "cash_attachment_add", "cash_movements", mov.id, null, { files: prepared.map((f) => ({ name: f.fileName, sha256: f.sha256 })) }));
      });
      prepared = [];
      return Response.json({ ok: true });
    }

    /* ---------------- FECHAR CAIXA ---------------- */
    if (action === "close") {
      if (!can(me, "cash.close")) throw new HttpError(403, "Somente o administrador pode fechar o caixa.");
      const { data } = await readPayload(req);
      const sessionId = Number(data.sessionId);
      const counted = parseMoney(data.countedValue, { allowZero: true });
      if (counted === null) throw new HttpError(400, "Informe o valor contado fisicamente (zero ou positivo, até 2 casas).");
      const closingNotes = str(data.closingNotes, 2000) || null;
      const justification = str(data.differenceJustification, 2000) || null;

      const closed = await db.transaction(async (tx) => {
        // FOR UPDATE: serializa fechamentos simultâneos e aguarda lançamentos em andamento.
        const [s] = await tx.select().from(cashSessions).where(eq(cashSessions.id, sessionId)).for("update");
        if (!s) throw new HttpError(404, "Sessão de caixa não encontrada.");
        if (s.status !== "aberto") throw new HttpError(409, "Este caixa já foi fechado.");
        if (data.version !== undefined && Number(data.version) !== s.version) throw new HttpError(409, "O caixa foi alterado por outro usuário. Recarregue a tela.");
        const movs = await tx.select().from(cashMovements).where(eq(cashMovements.sessionId, s.id));
        const sum = summarizeCash(s.openingBalance, movs.map((m) => ({ type: m.type, amount: m.amount, isCash: m.isCash, afterClosing: m.afterClosing })));
        // Controle de concorrência otimista: o administrador fecha sobre os valores que está vendo.
        if (data.expectedSeen !== undefined && (Math.abs(Number(data.expectedSeen) - sum.expected) > 0.004 || Number(data.countSeen) !== sum.count)) {
          throw new HttpError(409, "Novas movimentações foram registradas enquanto você fechava o caixa. Revise os valores atualizados.", { code: "STALE", summary: sum });
        }
        const diff = closingDifference(counted, sum.expected);
        if (Math.abs(diff) >= 0.01 && (!justification || justification.length < MIN_JUSTIFICATION)) {
          throw new HttpError(400, `Há diferença de ${diff.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} entre o esperado e o contado. Informe a justificativa (mínimo ${MIN_JUSTIFICATION} caracteres).`, { code: "JUSTIFICATION_REQUIRED", difference: diff });
        }
        // Integração com o fechamento legado (tela Dinheiro Físico), sem sobrescrever registros existentes.
        const [legacy] = await tx.select().from(cashClosings).where(and(eq(cashClosings.date, s.businessDate), eq(cashClosings.financialAccountId, s.financialAccountId))).limit(1);
        let legacyId = legacy?.id ?? null;
        if (!legacy) {
          const [lc] = await tx
            .insert(cashClosings)
            .values({ date: s.businessDate, financialAccountId: s.financialAccountId, systemBalance: sum.expected.toFixed(2), countedValue: counted.toFixed(2), difference: diff.toFixed(2), justification, responsible: me.name, createdBy: me.id, createdAt: new Date() })
            .returning({ id: cashClosings.id });
          legacyId = lc.id;
        }
        const [updated] = await tx
          .update(cashSessions)
          .set({
            status: "fechado",
            totalIn: sum.totalIn.toFixed(2),
            totalOut: sum.totalOut.toFixed(2),
            cashIn: sum.cashIn.toFixed(2),
            cashOut: sum.cashOut.toFixed(2),
            expectedBalance: sum.expected.toFixed(2),
            countedValue: counted.toFixed(2),
            difference: diff.toFixed(2),
            movementCount: sum.count,
            closingNotes,
            differenceJustification: justification,
            closedBy: me.id,
            closedAt: new Date(),
            cashClosingId: legacyId,
            version: s.version + 1,
          })
          .where(and(eq(cashSessions.id, s.id), eq(cashSessions.status, "aberto")))
          .returning();
        await tx.insert(auditLogs).values(auditRow(me.id, "cash_close", "cash_sessions", s.id, { status: "aberto", ...sum }, { status: "fechado", countedValue: counted, difference: diff, legacyClosingId: legacyId }, justification));
        return updated;
      });
      return Response.json(await sessionView(me, closed));
    }

    throw new HttpError(400, "Ação inválida.");
  } catch (e) {
    if (prepared.length) await Promise.all(prepared.map((p) => removeStored(p.storedPath)));
    return fail(e);
  }
}

/** Movimentações e caixas não podem ser alterados nem excluídos (somente ajustes). */
export async function PUT() {
  return Response.json({ error: "Movimentações de caixa não podem ser alteradas. Registre um ajuste (administrador)." }, { status: 405 });
}
export async function DELETE() {
  return Response.json({ error: "Movimentações e caixas não podem ser excluídos. Registre um ajuste (administrador)." }, { status: 405 });
}
