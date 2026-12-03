"use client";

import { useState } from "react";
import AppShell from "@/components/AppShell";
import { Alert, Btn, Card, Field, FileDrop, Modal, PageHeader, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { CashStatusBanner, CashSummaryStats, ClosingInfo, DifferenceBadge, MovementsTable, type CashMovementView, type CashSessionView } from "@/components/cash";
import { api, apiForm, ApiError, useApiData, useCatalog, useUser } from "@/lib/client";
import { brl, fmtDate, fmtDateTime } from "@/lib/format";
import { CASH_OPERATIONS, cashOperationsFor, closingDifference, MIN_JUSTIFICATION, type CashType } from "@/lib/cash-rules";
import { ArrowDownCircle, ArrowUpCircle, Lock, LockOpen, RefreshCw, Wrench } from "lucide-react";

type CurrentData = {
  today: string;
  permissions: { open: boolean; close: boolean; adjust: boolean; viewAll: boolean; registerIn: boolean; registerOut: boolean; attach: boolean };
  caixaAccounts: { id: number; name: string }[];
  otherAccounts: { id: number; name: string; type: string }[];
  paymentMethods: { id: number; name: string; isCash: boolean }[];
  accountId: number | null;
  openSessions: { id: number; financialAccountId: number; businessDate: string }[];
  suggestion: { lastCounted: number | null; systemBalance: number | null } | null;
  current: CashSessionView | null;
};

type MovForm = { type: CashType; operation: string; description: string; amount: string; paymentMethodId: string; destinationAccountId: string; chartAccountId: string; contactId: string; notes: string; justification: string; adjustsMovementId: number | null };

const RECEIPT_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp";

export default function CaixaPage() {
  const { user } = useUser();
  const { catalog } = useCatalog();
  const [accountId, setAccountId] = useState<string>("");
  // Acompanhamento em tempo real: o painel é atualizado automaticamente a cada 5 segundos.
  const { data, error, updatedAt, reload } = useApiData<CurrentData>(`/api/caixa${accountId ? `?accountId=${accountId}` : ""}`, { pollMs: 5000 });
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const [showOpen, setShowOpen] = useState(false);
  const [openForm, setOpenForm] = useState({ businessDate: "", openingBalance: "0", notes: "" });
  const [movModal, setMovModal] = useState<null | "lancamento" | "ajuste">(null);
  const [movForm, setMovForm] = useState<MovForm | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [showClose, setShowClose] = useState(false);
  const [closeForm, setCloseForm] = useState({ countedValue: "", closingNotes: "", differenceJustification: "" });
  const [attachFor, setAttachFor] = useState<CashMovementView | null>(null);
  const [modalError, setModalError] = useState("");
  // Valores que o administrador está vendo ao fechar (controle de concorrência otimista).
  const [closeSnapshot, setCloseSnapshot] = useState<{ expected: number; count: number; version: number } | null>(null);
  const load = reload;

  const view = data?.current ?? null;
  const session = view?.session ?? null;
  const isOpen = session?.status === "aberto";
  const perms = data?.permissions;
  const selectedAccount = data?.caixaAccounts.find((a) => a.id === data.accountId);

  function startOpen() {
    setModalError("");
    const suggested = data?.suggestion?.lastCounted ?? 0;
    setOpenForm({ businessDate: data?.today ?? "", openingBalance: String(suggested.toFixed(2)), notes: "" });
    setShowOpen(true);
  }

  async function doOpen() {
    setModalError("");
    setBusy(true);
    try {
      await api("/api/caixa?action=open", { method: "POST", body: JSON.stringify({ financialAccountId: data?.accountId, businessDate: openForm.businessDate, openingBalance: Number(openForm.openingBalance.replace(",", ".")), notes: openForm.notes }) });
      setShowOpen(false);
      setNotice("Caixa aberto com sucesso.");
      load();
    } catch (e) {
      setModalError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setBusy(false);
    }
  }

  function startMovement(type: CashType) {
    setModalError("");
    setFiles([]);
    setMovForm({ type, operation: cashOperationsFor(type)[0], description: "", amount: "", paymentMethodId: data?.paymentMethods.find((m) => m.isCash)?.id.toString() ?? "", destinationAccountId: "", chartAccountId: "", contactId: "", notes: "", justification: "", adjustsMovementId: null });
    setMovModal("lancamento");
  }

  function startAdjust(m?: CashMovementView) {
    setModalError("");
    setFiles([]);
    if (m) {
      const type: CashType = m.type === "entrada" ? "saida" : "entrada";
      setMovForm({ type, operation: type === "entrada" ? "ajuste_entrada" : "ajuste_saida", description: `Estorno da movimentação #${m.id}: ${m.description}`.slice(0, 300), amount: m.amountNum.toFixed(2), paymentMethodId: data?.paymentMethods.find((p) => p.name === m.methodName)?.id.toString() ?? "", destinationAccountId: "", chartAccountId: "", contactId: "", notes: "", justification: "", adjustsMovementId: m.id });
    } else {
      setMovForm({ type: "entrada", operation: "ajuste_entrada", description: "", amount: "", paymentMethodId: data?.paymentMethods.find((p) => p.isCash)?.id.toString() ?? "", destinationAccountId: "", chartAccountId: "", contactId: "", notes: "", justification: "", adjustsMovementId: null });
    }
    setMovModal("ajuste");
  }

  const selectedMethod = data?.paymentMethods.find((m) => String(m.id) === movForm?.paymentMethodId);
  const nonCash = !!movForm && !!selectedMethod && !selectedMethod.isCash;

  async function saveMovement() {
    if (!movForm || !session) return;
    setModalError("");
    const amount = Number(movForm.amount.replace(",", "."));
    if (!movForm.description.trim() || movForm.description.trim().length < 3) return setModalError("Descreva a movimentação (mínimo 3 caracteres).");
    if (!Number.isFinite(amount) || amount <= 0) return setModalError("Informe um valor maior que zero.");
    if (nonCash && !movForm.destinationAccountId) return setModalError("Selecione a conta bancária de destino.");
    if (movModal === "ajuste" && movForm.justification.trim().length < MIN_JUSTIFICATION) return setModalError(`A justificativa do ajuste é obrigatória (mínimo ${MIN_JUSTIFICATION} caracteres).`);
    setBusy(true);
    try {
      const form = new FormData();
      form.append("data", JSON.stringify({ ...movForm, amount, sessionId: session.id }));
      for (const f of files) form.append("files", f);
      await apiForm(`/api/caixa?action=${movModal === "ajuste" ? "adjust" : "movement"}`, form);
      setMovModal(null);
      setNotice(movModal === "ajuste" ? "Ajuste registrado e auditado." : `Movimentação registrada às ${new Date().toLocaleTimeString("pt-BR")}.`);
      load();
    } catch (e) {
      setModalError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setBusy(false);
    }
  }

  function startClose() {
    if (!view?.summary || !session) return;
    setModalError("");
    setCloseSnapshot({ expected: view.summary.expected, count: view.summary.count, version: session.version });
    setCloseForm({ countedValue: "", closingNotes: "", differenceJustification: "" });
    setShowClose(true);
  }

  const counted = Number(closeForm.countedValue.replace(",", "."));
  const diff = closeForm.countedValue !== "" && Number.isFinite(counted) && closeSnapshot ? closingDifference(counted, closeSnapshot.expected) : null;

  async function doClose() {
    if (!session || !closeSnapshot) return;
    setModalError("");
    if (closeForm.countedValue === "" || !Number.isFinite(counted) || counted < 0) return setModalError("Informe o valor contado fisicamente.");
    if (diff !== null && Math.abs(diff) >= 0.01 && closeForm.differenceJustification.trim().length < MIN_JUSTIFICATION) return setModalError(`Há diferença de ${brl(diff)}. A justificativa é obrigatória (mínimo ${MIN_JUSTIFICATION} caracteres).`);
    setBusy(true);
    try {
      await api("/api/caixa?action=close", {
        method: "POST",
        body: JSON.stringify({ sessionId: session.id, countedValue: counted, closingNotes: closeForm.closingNotes, differenceJustification: closeForm.differenceJustification, expectedSeen: closeSnapshot.expected, countSeen: closeSnapshot.count, version: closeSnapshot.version }),
      });
      setShowClose(false);
      setNotice("Caixa fechado. Novos lançamentos estão bloqueados.");
      load();
    } catch (e) {
      if (e instanceof ApiError && e.data?.code === "STALE") {
        const s = e.data.summary as { expected: number; count: number };
        setCloseSnapshot({ expected: s.expected, count: s.count, version: closeSnapshot.version });
        load();
      }
      setModalError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setBusy(false);
    }
  }

  async function doAttach() {
    if (!attachFor || !files.length) return setModalError("Selecione o comprovante.");
    setBusy(true);
    setModalError("");
    try {
      const form = new FormData();
      form.append("data", JSON.stringify({ movementId: attachFor.id }));
      for (const f of files) form.append("files", f);
      await apiForm("/api/caixa?action=attach", form);
      setAttachFor(null);
      setNotice("Comprovante anexado.");
      load();
    } catch (e) {
      setModalError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setBusy(false);
    }
  }

  function addFiles(list: File[]) {
    setModalError("");
    const ok = list.filter((f) => /\.(pdf|png|jpe?g|webp)$/i.test(f.name) && f.size <= 5 * 1024 * 1024);
    if (ok.length !== list.length) setModalError("Comprovantes aceitos: PDF, PNG, JPG ou WebP de até 5 MB.");
    setFiles((cur) => [...cur, ...ok].slice(0, 5));
  }

  const canRegister = isOpen && (perms?.registerIn || perms?.registerOut);
  const staleDay = isOpen && session && !session.isToday;
  const charts = catalog.chartAccounts.filter((c) => c.active && movForm && c.type === (movForm.type === "entrada" ? "receita" : "despesa"));

  return (
    <AppShell>
      <PageHeader
        title="Caixa Diário"
        subtitle={user ? `${user.name} · ${updatedAt ? `atualizado às ${updatedAt.toLocaleTimeString("pt-BR")}` : "carregando…"}` : ""}
        actions={
          <>
            <Btn variant="ghost" onClick={() => load()}><RefreshCw className="h-4 w-4" /> Atualizar</Btn>
            {perms?.open && !isOpen && data?.accountId && <Btn variant="success" onClick={startOpen}><LockOpen className="h-4 w-4" /> ABRIR CAIXA</Btn>}
            {perms?.close && isOpen && <Btn variant="danger" onClick={startClose}><Lock className="h-4 w-4" /> FECHAR CAIXA</Btn>}
          </>
        }
      />

      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {notice && <div className="mb-3" onClick={() => setNotice("")}><Alert tone="green">{notice}</Alert></div>}

      {data && data.caixaAccounts.length === 0 && <Alert tone="amber">Nenhuma conta do tipo “caixa” está cadastrada. Cadastre uma em Contas Bancárias (tipo Caixa) para usar o Caixa Diário.</Alert>}

      {data && data.caixaAccounts.length > 1 && (
        <Card className="mb-3 p-3">
          <Field label="Caixa">
            <select className={inputCls} value={accountId || String(data.accountId ?? "")} onChange={(e) => setAccountId(e.target.value)}>
              {data.caixaAccounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}{data.openSessions.some((s) => s.financialAccountId === a.id) ? " · ABERTO" : ""}</option>
              ))}
            </select>
          </Field>
        </Card>
      )}

      {data && data.accountId && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_auto]">
            <CashStatusBanner status={session?.status ?? null} date={session?.businessDate} account={selectedAccount?.name} />
            {canRegister && (
              <div className="grid grid-cols-2 gap-2 sm:flex">
                {perms?.registerIn && <Btn variant="success" className="py-3 text-base" onClick={() => startMovement("entrada")}><ArrowUpCircle className="h-5 w-5" /> Registrar entrada</Btn>}
                {perms?.registerOut && <Btn variant="danger" className="py-3 text-base" onClick={() => startMovement("saida")}><ArrowDownCircle className="h-5 w-5" /> Registrar saída</Btn>}
              </div>
            )}
          </div>

          {staleDay && <Alert tone="amber">Atenção: o caixa aberto é do dia {fmtDate(session!.businessDate)}. {perms?.close ? "Feche-o e abra o caixa de hoje." : "Solicite ao administrador o fechamento e a abertura do caixa de hoje."}</Alert>}

          {session && (
            <p className="text-xs text-slate-500">
              Aberto por <strong>{session.openedByName}</strong> em {fmtDateTime(session.openedAt)}
              {session.openingNotes ? ` · “${session.openingNotes}”` : ""}
            </p>
          )}

          {view?.summary && <CashSummaryStats summary={view.summary} />}

          {view && !view.summary && (
            <Card className="p-4">
              <p className="text-sm font-semibold text-[#1b2547]">Minhas movimentações neste caixa</p>
              <p className="mt-1 text-sm text-slate-600">{view.ownSummary.count} lançamento(s) · entradas {brl(view.ownSummary.totalIn)} · saídas {brl(view.ownSummary.totalOut)}</p>
            </Card>
          )}

          {view && <ClosingInfo view={view} />}

          {view && view.byUser.length > 0 && (
            <Card className="p-4">
              <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Lançamentos por usuário</h3>
              <TableWrap>
                <table className="w-full border-collapse bg-white">
                  <thead><tr><th className={thCls}>Usuário</th><th className={thCls}>Qtde</th><th className={thCls}>Entradas</th><th className={thCls}>Saídas</th><th className={thCls}>Último lançamento</th></tr></thead>
                  <tbody>
                    {view.byUser.map((u) => (
                      <tr key={u.userId} className="border-t border-slate-100">
                        <td className={`${tdCls} font-semibold`}>{u.name}</td>
                        <td className={tdCls}>{u.count}</td>
                        <td className={`${tdCls} text-emerald-700`}>{brl(u.totalIn)}</td>
                        <td className={`${tdCls} text-red-700`}>{brl(u.totalOut)}</td>
                        <td className={tdCls}>{u.lastAt ? fmtDateTime(u.lastAt) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </Card>
          )}

          {view && (
            <Card className="p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#1b2547]">{view.summary ? "Últimas movimentações" : "Minhas movimentações"} ({view.movements.length})</h3>
                {perms?.adjust && <Btn variant="outline" onClick={() => startAdjust()}><Wrench className="h-4 w-4" /> Ajuste excepcional</Btn>}
              </div>
              <MovementsTable movements={view.movements} showUser={!!view.summary} onAdjust={perms?.adjust ? startAdjust : undefined} onAttach={perms?.attach ? (m) => { setFiles([]); setModalError(""); setAttachFor(m); } : undefined} />
            </Card>
          )}
        </div>
      )}

      {/* ---------- Abrir caixa ---------- */}
      {showOpen && data && (
        <Modal title="Abrir caixa" onClose={() => setShowOpen(false)}>
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Caixa"><input className={inputCls} value={selectedAccount?.name ?? ""} disabled /></Field>
              <Field label="Data"><input type="date" className={inputCls} value={openForm.businessDate} max={data.today} onChange={(e) => setOpenForm({ ...openForm, businessDate: e.target.value })} /></Field>
              <Field label="Horário de abertura"><input className={inputCls} value="Automático (registrado pelo servidor)" disabled /></Field>
              <Field label="Responsável pela abertura"><input className={inputCls} value={user?.name ?? ""} disabled /></Field>
              <Field label="Saldo inicial em dinheiro (R$) *"><input type="number" min="0" step="0.01" inputMode="decimal" className={inputCls} value={openForm.openingBalance} onChange={(e) => setOpenForm({ ...openForm, openingBalance: e.target.value })} /></Field>
            </div>
            {data.suggestion && (
              <p className="text-xs text-slate-500">
                Referências: último valor contado no fechamento {data.suggestion.lastCounted !== null ? brl(data.suggestion.lastCounted) : "—"} · saldo da conta no sistema {data.suggestion.systemBalance !== null ? brl(data.suggestion.systemBalance) : "—"}. É permitido abrir com saldo zero.
              </p>
            )}
            <Field label="Observações (opcional)"><textarea className={inputCls} rows={2} maxLength={1000} value={openForm.notes} onChange={(e) => setOpenForm({ ...openForm, notes: e.target.value })} /></Field>
            {modalError && <Alert>{modalError}</Alert>}
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setShowOpen(false)}>Cancelar</Btn>
              <Btn variant="success" onClick={doOpen} disabled={busy}><LockOpen className="h-4 w-4" /> Abrir caixa</Btn>
            </div>
          </div>
        </Modal>
      )}

      {/* ---------- Movimentação / ajuste ---------- */}
      {movModal && movForm && data && (
        <Modal title={movModal === "ajuste" ? (movForm.adjustsMovementId ? `Ajuste/estorno da movimentação #${movForm.adjustsMovementId}` : "Ajuste excepcional") : movForm.type === "entrada" ? "Registrar entrada" : "Registrar saída"} onClose={() => setMovModal(null)}>
          <div className="space-y-3">
            {movModal === "ajuste" && (
              <Alert tone="amber">O ajuste gera um <strong>novo registro</strong> (o lançamento original é mantido) e fica na trilha de auditoria. {session?.status === "fechado" ? "Como o caixa está fechado, o ajuste não altera o fechamento do dia e é datado hoje." : ""}</Alert>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {movModal === "ajuste" && (
                <Field label="Tipo">
                  <select className={inputCls} value={movForm.type} onChange={(e) => { const t = e.target.value as CashType; setMovForm({ ...movForm, type: t, operation: t === "entrada" ? "ajuste_entrada" : "ajuste_saida", chartAccountId: "" }); }}>
                    <option value="entrada">Entrada</option><option value="saida">Saída</option>
                  </select>
                </Field>
              )}
              <Field label="Categoria *">
                <select className={inputCls} value={movForm.operation} onChange={(e) => setMovForm({ ...movForm, operation: e.target.value })}>
                  {cashOperationsFor(movForm.type, movModal === "ajuste").map((op) => <option key={op} value={op}>{CASH_OPERATIONS[op].label}</option>)}
                </select>
              </Field>
              <Field label="Valor (R$) *"><input type="number" min="0.01" step="0.01" inputMode="decimal" autoFocus className={`${inputCls} text-lg font-bold`} value={movForm.amount} onChange={(e) => setMovForm({ ...movForm, amount: e.target.value })} /></Field>
              <Field label="Descrição *" className="sm:col-span-2"><input className={inputCls} maxLength={300} placeholder="Ex.: Mensalidade de março — aluno João" value={movForm.description} onChange={(e) => setMovForm({ ...movForm, description: e.target.value })} /></Field>
              <Field label="Forma de pagamento">
                <select className={inputCls} value={movForm.paymentMethodId} onChange={(e) => setMovForm({ ...movForm, paymentMethodId: e.target.value })}>
                  {data.paymentMethods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </Field>
              {nonCash && (
                <Field label="Conta bancária de destino *">
                  <select className={inputCls} value={movForm.destinationAccountId} onChange={(e) => setMovForm({ ...movForm, destinationAccountId: e.target.value })}>
                    <option value="">Selecione…</option>
                    {data.otherAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </Field>
              )}
              <Field label="Plano de contas (opcional)">
                <select className={inputCls} value={movForm.chartAccountId} onChange={(e) => setMovForm({ ...movForm, chartAccountId: e.target.value })}>
                  <option value="">—</option>
                  {charts.map((c) => <option key={c.id} value={c.id}>{c.code ? `${c.code} ` : ""}{c.name}</option>)}
                </select>
              </Field>
              <Field label="Cliente / pagador (opcional)">
                <select className={inputCls} value={movForm.contactId} onChange={(e) => setMovForm({ ...movForm, contactId: e.target.value })}>
                  <option value="">—</option>
                  {catalog.contacts.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
            </div>
            {nonCash && <p className="text-xs text-slate-500">Pagamentos que não são em dinheiro aparecem no caixa, mas não alteram o saldo físico da gaveta; o valor é lançado na conta bancária escolhida.</p>}
            <Field label="Observações"><textarea className={inputCls} rows={2} maxLength={1000} value={movForm.notes} onChange={(e) => setMovForm({ ...movForm, notes: e.target.value })} /></Field>
            {movModal === "ajuste" && (
              <Field label={`Justificativa do ajuste * (mín. ${MIN_JUSTIFICATION} caracteres)`}><textarea className={inputCls} rows={2} maxLength={2000} value={movForm.justification} onChange={(e) => setMovForm({ ...movForm, justification: e.target.value })} /></Field>
            )}
            {(perms?.attach || movModal === "ajuste") && (
              <div>
                <FileDrop accept={RECEIPT_ACCEPT} multiple onFiles={addFiles} label="Anexar comprovantes (opcional)" hint="PDF, PNG, JPG ou WebP · até 5 MB cada · máx. 5" />
                {files.length > 0 && <p className="mt-1 text-xs text-slate-600">{files.map((f) => f.name).join(", ")} <button className="ml-1 text-red-600 underline" onClick={() => setFiles([])}>remover</button></p>}
              </div>
            )}
            <p className="text-xs text-slate-500">Data e horário são registrados automaticamente, junto com o usuário responsável ({user?.name}). Após salvo, o lançamento não pode ser editado nem excluído.</p>
            {modalError && <Alert>{modalError}</Alert>}
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setMovModal(null)}>Cancelar</Btn>
              <Btn variant={movForm.type === "entrada" ? "success" : "danger"} onClick={saveMovement} disabled={busy}>{busy ? "Salvando…" : movModal === "ajuste" ? "Registrar ajuste" : "Confirmar lançamento"}</Btn>
            </div>
          </div>
        </Modal>
      )}

      {/* ---------- Fechar caixa ---------- */}
      {showClose && view?.summary && session && (
        <Modal title="Fechar caixa" onClose={() => setShowClose(false)}>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-4">
              <div><p className="text-xs uppercase text-slate-500">Saldo inicial</p><p className="font-bold">{brl(view.summary.opening)}</p></div>
              <div><p className="text-xs uppercase text-slate-500">Entradas (dinheiro)</p><p className="font-bold text-emerald-700">{brl(view.summary.cashIn)}</p></div>
              <div><p className="text-xs uppercase text-slate-500">Saídas (dinheiro)</p><p className="font-bold text-red-700">{brl(view.summary.cashOut)}</p></div>
              <div><p className="text-xs uppercase text-slate-500">Saldo esperado</p><p className="text-lg font-extrabold">{brl(closeSnapshot?.expected ?? view.summary.expected)}</p></div>
            </div>
            <p className="text-xs text-slate-500">{view.summary.count} movimentação(ões) · entradas totais {brl(view.summary.totalIn)} · saídas totais {brl(view.summary.totalOut)} (inclui outras formas de pagamento)</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Valor contado fisicamente (R$) *"><input type="number" min="0" step="0.01" inputMode="decimal" autoFocus className={`${inputCls} text-lg font-bold`} value={closeForm.countedValue} onChange={(e) => setCloseForm({ ...closeForm, countedValue: e.target.value })} /></Field>
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Diferença (contado − esperado)</p>
                <div className="flex h-[42px] items-center gap-2">{diff === null ? <span className="text-sm text-slate-400">informe o valor contado</span> : <><span className={`text-lg font-extrabold ${Math.abs(diff) < 0.01 ? "text-emerald-700" : "text-red-700"}`}>{brl(diff)}</span><DifferenceBadge value={diff} /></>}</div>
              </div>
              <Field label="Data e horário do fechamento"><input className={inputCls} value="Automático (registrado pelo servidor)" disabled /></Field>
              <Field label="Administrador responsável"><input className={inputCls} value={user?.name ?? ""} disabled /></Field>
            </div>
            {diff !== null && Math.abs(diff) >= 0.01 && (
              <Field label={`Justificativa da diferença * (mín. ${MIN_JUSTIFICATION} caracteres)`}><textarea className={inputCls} rows={2} maxLength={2000} value={closeForm.differenceJustification} onChange={(e) => setCloseForm({ ...closeForm, differenceJustification: e.target.value })} /></Field>
            )}
            <Field label="Observações do fechamento"><textarea className={inputCls} rows={2} maxLength={2000} value={closeForm.closingNotes} onChange={(e) => setCloseForm({ ...closeForm, closingNotes: e.target.value })} /></Field>
            <Alert tone="amber">Após o fechamento, o caixa fica <strong>bloqueado</strong>: não serão aceitos novos lançamentos, alterações ou exclusões. Correções só por ajuste do administrador, com justificativa.</Alert>
            {modalError && <Alert>{modalError}</Alert>}
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setShowClose(false)}>Cancelar</Btn>
              <Btn variant="danger" onClick={doClose} disabled={busy}><Lock className="h-4 w-4" /> {busy ? "Fechando…" : "Confirmar fechamento"}</Btn>
            </div>
          </div>
        </Modal>
      )}

      {/* ---------- Anexar comprovante ---------- */}
      {attachFor && (
        <Modal title={`Anexar comprovante · movimentação #${attachFor.id}`} onClose={() => setAttachFor(null)}>
          <div className="space-y-3">
            <p className="text-sm text-slate-600">{attachFor.description} · {brl(attachFor.amountNum)}</p>
            <FileDrop accept={RECEIPT_ACCEPT} multiple onFiles={addFiles} label="Clique ou arraste o comprovante" hint="PDF, PNG, JPG ou WebP · até 5 MB" />
            {files.length > 0 && <p className="text-xs text-slate-600">{files.map((f) => f.name).join(", ")}</p>}
            {modalError && <Alert>{modalError}</Alert>}
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setAttachFor(null)}>Cancelar</Btn>
              <Btn onClick={doAttach} disabled={busy || !files.length}>Anexar</Btn>
            </div>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}
