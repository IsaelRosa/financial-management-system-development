"use client";

import { useState } from "react";
import AppShell from "@/components/AppShell";
import { Alert, Badge, Btn, Card, Empty, Field, Modal, PageHeader, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { CashStatusBadge, CashSummaryStats, ClosingInfo, DifferenceBadge, MovementsTable, type CashMovementView, type CashSessionView, type CashSummaryView } from "@/components/cash";
import { api, useApiData } from "@/lib/client";
import { brl, fmtDate, fmtDateTime } from "@/lib/format";
import { exportExcel } from "@/lib/export";
import { MIN_JUSTIFICATION, type CashType } from "@/lib/cash-rules";
import { Eye, FileSpreadsheet, Wrench } from "lucide-react";

type SessionRow = {
  id: number; businessDate: string; status: string; accountName: string; openedByName: string; openedAt: string;
  closedByName: string | null; closedAt: string | null; summary: CashSummaryView; countedValue: number | null; difference: number | null;
  differenceJustification: string | null; adjustmentsAfterClosing: number;
};
type MyMovement = { id: number; businessDate: string; sessionStatus: string; type: string; operationLabel: string; description: string; amountNum: number; createdAt: string; kind: string };
type HistoryData = {
  permissions: { adjust: boolean; viewAll: boolean };
  caixaAccounts: { id: number; name: string }[];
  paymentMethods: { id: number; name: string; isCash: boolean }[];
  otherAccounts: { id: number; name: string }[];
  sessions: SessionRow[];
  myMovements: MyMovement[];
};

export default function HistoricoCaixasPage() {
  const [filters, setFilters] = useState({ from: "", to: "", accountId: "", status: "" });
  const [query, setQuery] = useState("view=history");
  const { data, error: loadError, reload } = useApiData<HistoryData>(`/api/caixa?${query}`);
  const [detail, setDetail] = useState<(CashSessionView & { paymentMethods: HistoryData["paymentMethods"] }) | null>(null);
  const [actionError, setError] = useState("");
  const error = actionError || loadError;
  const [adjust, setAdjust] = useState<null | { type: CashType; amount: string; description: string; justification: string; adjustsMovementId: number | null; paymentMethodId: string; destinationAccountId: string }>(null);
  const [adjError, setAdjError] = useState("");
  const [busy, setBusy] = useState(false);

  function load() {
    const q = new URLSearchParams({ view: "history", ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) }).toString();
    if (q === query) reload();
    else setQuery(q);
  }

  async function open(id: number) {
    try {
      setDetail(await api(`/api/caixa?view=session&id=${id}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro.");
    }
  }

  function startAdjust(m?: CashMovementView) {
    setAdjError("");
    const cashId = data?.paymentMethods.find((p) => p.isCash)?.id.toString() ?? "";
    setAdjust(m
      ? { type: m.type === "entrada" ? "saida" : "entrada", amount: m.amountNum.toFixed(2), description: `Estorno da movimentação #${m.id}: ${m.description}`.slice(0, 300), justification: "", adjustsMovementId: m.id, paymentMethodId: data?.paymentMethods.find((p) => p.name === m.methodName)?.id.toString() ?? cashId, destinationAccountId: "" }
      : { type: "entrada", amount: "", description: "", justification: "", adjustsMovementId: null, paymentMethodId: cashId, destinationAccountId: "" });
  }

  async function saveAdjust() {
    if (!adjust || !detail) return;
    if (adjust.justification.trim().length < MIN_JUSTIFICATION) return setAdjError(`Justificativa obrigatória (mínimo ${MIN_JUSTIFICATION} caracteres).`);
    setBusy(true);
    setAdjError("");
    try {
      await api("/api/caixa?action=adjust", {
        method: "POST",
        body: JSON.stringify({ ...adjust, amount: Number(adjust.amount.replace(",", ".")), operation: adjust.type === "entrada" ? "ajuste_entrada" : "ajuste_saida", sessionId: detail.session.id }),
      });
      setAdjust(null);
      await open(detail.session.id);
      reload();
    } catch (e) {
      setAdjError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setBusy(false);
    }
  }

  function exportXlsx() {
    if (!data) return;
    exportExcel("historico-caixas.xlsx", data.permissions.viewAll
      ? [{ name: "Caixas", rows: data.sessions.map((s) => ({ Data: s.businessDate, Caixa: s.accountName, Situação: s.status, "Aberto por": s.openedByName, Abertura: fmtDateTime(s.openedAt), "Saldo inicial": s.summary.opening, Entradas: s.summary.totalIn, Saídas: s.summary.totalOut, "Saldo esperado": s.summary.expected, Contado: s.countedValue, Diferença: s.difference, Justificativa: s.differenceJustification, "Fechado por": s.closedByName, Fechamento: s.closedAt ? fmtDateTime(s.closedAt) : "" })) }]
      : [{ name: "Minhas movimentações", rows: data.myMovements.map((m) => ({ Data: m.businessDate, Horário: fmtDateTime(m.createdAt), Tipo: m.type, Categoria: m.operationLabel, Descrição: m.description, Valor: m.amountNum })) }]);
  }

  const viewAll = data?.permissions.viewAll;
  const selMethod = data?.paymentMethods.find((p) => String(p.id) === adjust?.paymentMethodId);

  return (
    <AppShell>
      <PageHeader title="Histórico de Caixas" subtitle={viewAll ? "Aberturas, fechamentos, diferenças e ajustes" : "Suas movimentações registradas no caixa"} actions={<Btn variant="outline" onClick={exportXlsx}><FileSpreadsheet className="h-4 w-4" /> Excel</Btn>} />
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <Card className="mb-4 p-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Field label="De"><input type="date" className={inputCls} value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></Field>
          <Field label="Até"><input type="date" className={inputCls} value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></Field>
          <Field label="Caixa">
            <select className={inputCls} value={filters.accountId} onChange={(e) => setFilters({ ...filters, accountId: e.target.value })}>
              <option value="">Todos</option>
              {data?.caixaAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
          <Field label="Situação">
            <select className={inputCls} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
              <option value="">Todas</option><option value="aberto">Aberto</option><option value="fechado">Fechado</option>
            </select>
          </Field>
          <div className="flex items-end"><Btn className="w-full" onClick={load}>Filtrar</Btn></div>
        </div>
      </Card>

      {!data ? <Empty message="Carregando…" /> : viewAll ? (
        data.sessions.length === 0 ? <Empty message="Nenhum caixa no período." /> : (
          <TableWrap>
            <table className="w-full border-collapse bg-white">
              <thead><tr>
                <th className={thCls}>Data</th><th className={thCls}>Caixa</th><th className={thCls}>Situação</th><th className={thCls}>Abertura</th>
                <th className={thCls}>Inicial</th><th className={thCls}>Entradas</th><th className={thCls}>Saídas</th><th className={thCls}>Esperado</th>
                <th className={thCls}>Contado</th><th className={thCls}>Diferença</th><th className={thCls}>Fechamento</th><th className={thCls}></th>
              </tr></thead>
              <tbody>
                {data.sessions.map((s) => (
                  <tr key={s.id} className="border-t border-slate-100 hover:bg-slate-50">
                    <td className={`${tdCls} font-semibold`}>{fmtDate(s.businessDate)}</td>
                    <td className={tdCls}>{s.accountName}</td>
                    <td className={tdCls}><CashStatusBadge status={s.status} />{s.adjustmentsAfterClosing > 0 && <span className="ml-1"><Badge tone="amber">{s.adjustmentsAfterClosing} ajuste(s)</Badge></span>}</td>
                    <td className={tdCls}>{s.openedByName}<p className="text-[11px] text-slate-500">{fmtDateTime(s.openedAt)}</p></td>
                    <td className={`${tdCls} text-right`}>{brl(s.summary.opening)}</td>
                    <td className={`${tdCls} text-right text-emerald-700`}>{brl(s.summary.totalIn)}</td>
                    <td className={`${tdCls} text-right text-red-700`}>{brl(s.summary.totalOut)}</td>
                    <td className={`${tdCls} text-right font-bold`}>{brl(s.summary.expected)}</td>
                    <td className={`${tdCls} text-right`}>{s.countedValue === null ? "—" : brl(s.countedValue)}</td>
                    <td className={tdCls}><DifferenceBadge value={s.difference} /></td>
                    <td className={tdCls}>{s.closedByName ?? "—"}<p className="text-[11px] text-slate-500">{s.closedAt ? fmtDateTime(s.closedAt) : ""}</p></td>
                    <td className={tdCls}><button onClick={() => open(s.id)} className="rounded p-1.5 text-slate-600 hover:bg-slate-200" title="Detalhes"><Eye className="h-4 w-4" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )
      ) : data.myMovements.length === 0 ? <Empty message="Você ainda não registrou movimentações." /> : (
        <TableWrap>
          <table className="w-full border-collapse bg-white">
            <thead><tr><th className={thCls}>Data</th><th className={thCls}>Horário</th><th className={thCls}>Tipo</th><th className={thCls}>Categoria</th><th className={thCls}>Descrição</th><th className={thCls}>Valor</th><th className={thCls}>Caixa</th></tr></thead>
            <tbody>
              {data.myMovements.map((m) => (
                <tr key={m.id} className="border-t border-slate-100">
                  <td className={tdCls}>{fmtDate(m.businessDate)}</td>
                  <td className={tdCls}>{new Date(m.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</td>
                  <td className={tdCls}><Badge tone={m.type === "entrada" ? "green" : "red"}>{m.type === "entrada" ? "Entrada" : "Saída"}</Badge></td>
                  <td className={tdCls}>{m.operationLabel}</td>
                  <td className={`${tdCls} max-w-xs truncate`} title={m.description}>{m.description}</td>
                  <td className={`${tdCls} text-right font-bold`}>{brl(m.amountNum)}</td>
                  <td className={tdCls}><CashStatusBadge status={m.sessionStatus} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}

      {detail && (
        <Modal title={`Caixa de ${fmtDate(detail.session.businessDate)} · ${detail.session.accountName}`} onClose={() => { setDetail(null); setAdjust(null); }} wide>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <CashStatusBadge status={detail.session.status} />
              <span>Aberto por <strong>{detail.session.openedByName}</strong> em {fmtDateTime(detail.session.openedAt)}</span>
              {detail.session.openingNotes && <span className="text-slate-500">· “{detail.session.openingNotes}”</span>}
            </div>
            {detail.summary && <CashSummaryStats summary={detail.summary} />}
            <ClosingInfo view={detail} />
            {data?.permissions.adjust && !adjust && <Btn variant="outline" onClick={() => startAdjust()}><Wrench className="h-4 w-4" /> Ajuste excepcional</Btn>}
            {adjust && data && (
              <Card className="border-amber-200 p-3">
                <p className="mb-2 text-sm font-bold text-amber-800">{adjust.adjustsMovementId ? `Ajuste/estorno da movimentação #${adjust.adjustsMovementId}` : "Novo ajuste excepcional"}</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <Field label="Tipo"><select className={inputCls} value={adjust.type} onChange={(e) => setAdjust({ ...adjust, type: e.target.value as CashType })}><option value="entrada">Entrada</option><option value="saida">Saída</option></select></Field>
                  <Field label="Valor (R$)"><input type="number" step="0.01" min="0.01" className={inputCls} value={adjust.amount} onChange={(e) => setAdjust({ ...adjust, amount: e.target.value })} /></Field>
                  <Field label="Forma"><select className={inputCls} value={adjust.paymentMethodId} onChange={(e) => setAdjust({ ...adjust, paymentMethodId: e.target.value })}>{data.paymentMethods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
                  {selMethod && !selMethod.isCash && (
                    <Field label="Conta de destino"><select className={inputCls} value={adjust.destinationAccountId} onChange={(e) => setAdjust({ ...adjust, destinationAccountId: e.target.value })}><option value="">Original</option>{data.otherAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
                  )}
                  <Field label="Descrição" className="sm:col-span-3"><input className={inputCls} maxLength={300} value={adjust.description} onChange={(e) => setAdjust({ ...adjust, description: e.target.value })} /></Field>
                  <Field label={`Justificativa * (mín. ${MIN_JUSTIFICATION})`} className="sm:col-span-3"><textarea className={inputCls} rows={2} value={adjust.justification} onChange={(e) => setAdjust({ ...adjust, justification: e.target.value })} /></Field>
                </div>
                {adjError && <div className="mt-2"><Alert>{adjError}</Alert></div>}
                <div className="mt-2 flex justify-end gap-2">
                  <Btn variant="ghost" onClick={() => setAdjust(null)}>Cancelar</Btn>
                  <Btn variant="gold" onClick={saveAdjust} disabled={busy}>Registrar ajuste</Btn>
                </div>
              </Card>
            )}
            <MovementsTable movements={detail.movements} showUser={!!detail.summary} onAdjust={data?.permissions.adjust ? startAdjust : undefined} />
          </div>
        </Modal>
      )}
    </AppShell>
  );
}
