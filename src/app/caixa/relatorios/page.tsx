"use client";

import { useState } from "react";
import AppShell from "@/components/AppShell";
import { Alert, Badge, Btn, Card, Empty, Field, PageHeader, Stat, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { CashStatusBadge, DifferenceBadge } from "@/components/cash";
import { ImportStatusBadge } from "@/components/statements";
import { useApiData, useCatalog, useUser } from "@/lib/client";
import { can } from "@/lib/permissions";
import { brl, fmtDate, fmtDateTime, todayISO } from "@/lib/format";
import { exportExcel, exportPDF } from "@/lib/export";
import { CASH_OPERATIONS, type CashOperation } from "@/lib/cash-rules";
import { IMPORT_STATUS_LABELS } from "@/lib/statements/operations";
import { FileDown, FileSpreadsheet } from "lucide-react";

const REPORTS = [
  { key: "movimentacoes-dia", label: "Movimentações por dia", desc: "Entradas, saídas e saldo diário do caixa" },
  { key: "entradas-saidas", label: "Entradas e saídas", desc: "Todos os lançamentos do caixa, por categoria" },
  { key: "fechamentos", label: "Fechamento de caixa", desc: "Abertura, esperado, contado e diferença" },
  { key: "diferencas", label: "Diferenças de caixa", desc: "Fechamentos com sobra ou falta" },
  { key: "por-usuario", label: "Movimentações por usuário", desc: "Quem lançou o quê" },
  { key: "extratos", label: "Extratos importados", desc: "Arquivos, quantidades e situação" },
  { key: "conciliacao", label: "Conciliação bancária", desc: "Extrato × lançamentos do sistema" },
  { key: "auditoria", label: "Trilha de auditoria", desc: "Ações, valores anteriores/novos e justificativas", admin: true },
] as const;

type Any = Record<string, unknown>;
const today = () => todayISO(); // data local (não UTC)

export default function RelatoriosCaixaPage() {
  const { user } = useUser();
  const { catalog } = useCatalog();
  const [report, setReport] = useState<string>("movimentacoes-dia");
  const [f, setF] = useState({ from: `${today().slice(0, 8)}01`, to: today(), userId: "", chartAccountId: "", type: "", operation: "", accountId: "" });
  // Filtros aplicados (o relatório é regerado ao trocar de relatório ou clicar em "Gerar").
  const [applied, setApplied] = useState(f);
  const params = new URLSearchParams(Object.entries(applied).filter(([, v]) => v)).toString();
  const url = report === "auditoria" ? `/api/audit?${params}&limit=1000` : `/api/caixa/relatorios?report=${report}&${params}`;
  const { data: fetched, error, loading, stale, reload } = useApiData<Any>(url);
  const data = stale ? null : fetched;

  function load() {
    if (JSON.stringify(applied) === JSON.stringify(f)) reload();
    else setApplied(f);
  }

  const active = REPORTS.find((r) => r.key === report)!;
  const isAdmin = can(user, "audit.view");
  const period = `${fmtDate(applied.from)} a ${fmtDate(applied.to)}`;
  const rows = (data?.rows as Any[]) ?? [];
  const totals = (data?.totals as Record<string, number>) ?? {};

  /* ----------------------- exportação ----------------------- */
  function tableSpec(): { head: string[]; body: (string | number)[][]; xlsx: Record<string, unknown>[]; meta: string[] } {
    if (!data) return { head: [], body: [], xlsx: [], meta: [] };
    switch (report) {
      case "movimentacoes-dia": {
        const days = (data.days as Any[]) ?? [];
        return {
          head: ["Data", "Entradas", "Saídas", "Saldo do dia", "Lançamentos"],
          body: days.map((d) => [fmtDate(String(d.date)), brl(Number(d.entradas)), brl(Number(d.saidas)), brl(Number(d.saldo)), String(d.count)]),
          xlsx: days.map((d) => ({ Data: d.date, Entradas: d.entradas, Saídas: d.saidas, Saldo: d.saldo, Lançamentos: d.count })),
          meta: [`Entradas: ${brl(totals.entradas)}`, `Saídas: ${brl(totals.saidas)}`, `Saldo: ${brl(totals.saldo)}`],
        };
      }
      case "entradas-saidas":
      case "por-usuario": {
        const base = {
          head: ["Data", "Horário", "Tipo", "Categoria", "Descrição", "Forma", "Usuário", "Valor"],
          body: rows.map((r) => [fmtDate(String(r.businessDate)), new Date(String(r.createdAt)).toLocaleTimeString("pt-BR"), r.type === "entrada" ? "Entrada" : "Saída", String(r.operation), String(r.description) + (r.kind === "ajuste" ? " [AJUSTE]" : ""), String(r.method), String(r.user), brl(Number(r.amount))]),
          xlsx: rows.map((r) => ({ Data: r.businessDate, Horário: fmtDateTime(String(r.createdAt)), Tipo: r.type, Categoria: r.operation, "Plano de contas": r.category, Descrição: r.description, Forma: r.method, Usuário: r.user, Valor: r.amount, Ajuste: r.kind === "ajuste" ? "sim" : "", Justificativa: r.justification ?? "" })),
          meta: [`Entradas: ${brl(totals.entradas)}`, `Saídas: ${brl(totals.saidas)}`, `Lançamentos: ${totals.count}`],
        };
        if (report === "por-usuario") {
          const us = (data.users as Any[]) ?? [];
          return { ...base, head: ["Usuário", "Lançamentos", "Ajustes", "Entradas", "Saídas"], body: us.map((u) => [String(u.user), String(u.count), String(u.ajustes), brl(Number(u.entradas)), brl(Number(u.saidas))]), xlsx: us.map((u) => ({ Usuário: u.user, Lançamentos: u.count, Ajustes: u.ajustes, Entradas: u.entradas, Saídas: u.saidas })) };
        }
        return base;
      }
      case "fechamentos":
      case "diferencas":
        return {
          head: ["Data", "Caixa", "Situação", "Inicial", "Entradas", "Saídas", "Esperado", "Contado", "Diferença", "Justificativa", "Fechado por"],
          body: rows.map((r) => [fmtDate(String(r.businessDate)), String(r.account), String(r.status).toUpperCase(), brl(Number(r.opening)), brl(Number(r.totalIn)), brl(Number(r.totalOut)), brl(Number(r.expected)), r.counted === null ? "—" : brl(Number(r.counted)), r.difference === null ? "—" : brl(Number(r.difference)), String(r.justification ?? ""), String(r.closedBy ?? "")]),
          xlsx: rows.map((r) => ({ Data: r.businessDate, Caixa: r.account, Situação: r.status, "Aberto por": r.openedBy, Inicial: r.opening, Entradas: r.totalIn, Saídas: r.totalOut, "Entradas dinheiro": r.cashIn, "Saídas dinheiro": r.cashOut, Esperado: r.expected, Contado: r.counted, Diferença: r.difference, Justificativa: r.justification, "Fechado por": r.closedBy, Fechamento: r.closedAt ? fmtDateTime(String(r.closedAt)) : "" })),
          meta: [`Caixas: ${totals.sessions}`, `Fechados: ${totals.closed}`, `Diferença líquida: ${brl(totals.differences)}`, `Faltas: ${brl(totals.shortages)} · Sobras: ${brl(totals.surpluses)}`],
        };
      case "extratos":
        return {
          head: ["Arquivo", "Data/hora", "Usuário", "Conta", "Identificadas", "Importadas", "Ignoradas", "Duplicadas", "Situação"],
          body: rows.map((r) => [String(r.fileName), fmtDateTime(String(r.createdAt)), String(r.user), String(r.account), String(r.detected), String(r.imported), String(r.ignored), String(r.duplicates), IMPORT_STATUS_LABELS[String(r.status)]?.label ?? String(r.status)]),
          xlsx: rows.map((r) => ({ Arquivo: r.fileName, "Data/hora": fmtDateTime(String(r.createdAt)), Usuário: r.user, Conta: r.account, Formato: r.format, Identificadas: r.detected, Importadas: r.imported, Ignoradas: r.ignored, Duplicadas: r.duplicates, Situação: r.status })),
          meta: [`Arquivos: ${totals.files}`, `Importadas: ${totals.imported}`, `Duplicadas: ${totals.duplicates}`, `Com erro: ${totals.errors}`],
        };
      case "conciliacao": {
        const accs = (data.accounts as Any[]) ?? [];
        return {
          head: ["Conta", "Linhas extrato", "Conciliadas", "Pendentes no sistema", "Só no sistema", "Saldo extrato", "Saldo sistema"],
          body: accs.map((a) => [String(a.account), String(a.statementLines), String(a.reconciled), String((a.pendingInBank as Any[]).length), String((a.onlyInSystem as Any[]).length), a.lastStatementBalance ? brl(Number((a.lastStatementBalance as Any).value)) : "—", brl(Number(a.systemBalanceAtEnd))]),
          xlsx: accs.flatMap((a) => [
            ...(a.pendingInBank as Any[]).map((l) => ({ Conta: a.account, Situação: "No extrato, sem lançamento", Data: l.date, Descrição: l.description, Tipo: l.type, Valor: l.amount })),
            ...(a.onlyInSystem as Any[]).map((t) => ({ Conta: a.account, Situação: "Somente no sistema", Data: t.date, Descrição: t.description, Tipo: t.type, Valor: t.amount })),
          ]),
          meta: [],
        };
      }
      case "auditoria": {
        const logs = (data.logs as Any[]) ?? [];
        return {
          head: ["Data/hora", "Usuário", "Ação", "Registro", "Justificativa"],
          body: logs.map((l) => [fmtDateTime(String(l.createdAt)), String(l.userName), String(l.action), `${l.tableName ?? ""} #${l.recordId ?? ""}`, String(l.justification ?? "")]),
          xlsx: logs.map((l) => ({ "Data/hora": fmtDateTime(String(l.createdAt)), Usuário: l.userName, Ação: l.action, Tabela: l.tableName, Registro: l.recordId, "Valor anterior": l.oldData, "Valor novo": l.newData, Justificativa: l.justification })),
          meta: [],
        };
      }
    }
    return { head: [], body: [], xlsx: [], meta: [] };
  }

  function doExport(kind: "pdf" | "excel") {
    const t = tableSpec();
    if (kind === "excel") exportExcel(`${report}-${applied.from}-${applied.to}.xlsx`, [{ name: active.label, rows: t.xlsx }]);
    else exportPDF({ filename: `${report}-${applied.from}-${applied.to}.pdf`, title: active.label, subtitle: `Período: ${period}`, meta: t.meta, sections: [{ title: active.label, head: t.head, body: t.body }] });
  }

  const showFilter = (k: string) => {
    const map: Record<string, string[]> = {
      "movimentacoes-dia": ["userId", "chartAccountId", "type", "operation", "accountId"],
      "entradas-saidas": ["userId", "chartAccountId", "type", "operation", "accountId"],
      "por-usuario": ["userId", "chartAccountId", "type", "operation", "accountId"],
      fechamentos: ["userId", "accountId"],
      diferencas: ["userId", "accountId"],
      extratos: ["userId", "bankAccountId"],
      conciliacao: ["bankAccountId"],
      auditoria: ["userId"],
    };
    return map[report]?.includes(k);
  };

  return (
    <AppShell>
      <PageHeader
        title="Relatórios de Caixa e Conciliação"
        subtitle="Caixa Diário, extratos importados e trilha de auditoria"
        actions={
          <>
            <Btn variant="outline" onClick={() => doExport("excel")} disabled={!data}><FileSpreadsheet className="h-4 w-4" /> Excel</Btn>
            <Btn variant="outline" onClick={() => doExport("pdf")} disabled={!data}><FileDown className="h-4 w-4" /> PDF</Btn>
          </>
        }
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_1fr]">
        <Card className="h-fit p-3">
          <p className="px-2 pb-2 text-xs font-bold uppercase text-slate-500">Escolha o relatório</p>
          <div className="space-y-1">
            {REPORTS.filter((r) => !("admin" in r) || isAdmin).map((r) => (
              <button key={r.key} onClick={() => setReport(r.key)} className={`w-full rounded-lg px-3 py-2.5 text-left ${report === r.key ? "bg-[#1b2547] text-white" : "hover:bg-slate-100"}`}>
                <p className="text-sm font-semibold">{r.label}</p>
                <p className={`text-xs ${report === r.key ? "text-slate-300" : "text-slate-500"}`}>{r.desc}</p>
              </button>
            ))}
          </div>
        </Card>

        <div className="min-w-0">
          <Card className="mb-4 p-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Field label="De"><input type="date" className={inputCls} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
              <Field label="Até"><input type="date" className={inputCls} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
              {showFilter("userId") && (
                <Field label="Usuário">
                  <select className={inputCls} value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })}>
                    <option value="">Todos</option>
                    {catalog.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                </Field>
              )}
              {showFilter("type") && (
                <Field label="Tipo">
                  <select className={inputCls} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
                    <option value="">Todos</option><option value="entrada">Entradas</option><option value="saida">Saídas</option>
                  </select>
                </Field>
              )}
              {showFilter("operation") && (
                <Field label="Categoria do caixa">
                  <select className={inputCls} value={f.operation} onChange={(e) => setF({ ...f, operation: e.target.value })}>
                    <option value="">Todas</option>
                    {(Object.keys(CASH_OPERATIONS) as CashOperation[]).map((k) => <option key={k} value={k}>{CASH_OPERATIONS[k].label}</option>)}
                  </select>
                </Field>
              )}
              {showFilter("chartAccountId") && (
                <Field label="Plano de contas">
                  <select className={inputCls} value={f.chartAccountId} onChange={(e) => setF({ ...f, chartAccountId: e.target.value })}>
                    <option value="">Todas</option>
                    {catalog.chartAccounts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </Field>
              )}
              {(showFilter("accountId") || showFilter("bankAccountId")) && (
                <Field label={showFilter("bankAccountId") ? "Conta bancária" : "Caixa"}>
                  <select className={inputCls} value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })}>
                    <option value="">Todas</option>
                    {catalog.financialAccounts.filter((a) => (showFilter("bankAccountId") ? a.type !== "caixa" : a.type === "caixa")).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </Field>
              )}
              <div className="flex items-end"><Btn className="w-full" onClick={() => load()}>Gerar</Btn></div>
            </div>
          </Card>

          {error && <Alert>{error}</Alert>}
          {(loading || stale) && !error && <Empty message="Gerando relatório…" />}
          {data && <ReportBody report={report} data={data} />}
        </div>
      </div>
    </AppShell>
  );
}

function ReportBody({ report, data }: { report: string; data: Any }) {
  const rows = (data.rows as Any[]) ?? [];
  const totals = (data.totals as Record<string, number>) ?? {};

  if (report === "movimentacoes-dia") {
    const days = (data.days as Any[]) ?? [];
    return (
      <>
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Entradas" value={totals.entradas} tone="green" />
          <Stat label="Saídas" value={totals.saidas} tone="red" />
          <Stat label="Saldo do período" value={totals.saldo} tone="gold" />
          <Stat label="Lançamentos" value={String(totals.count)} tone="blue" />
        </div>
        {days.length === 0 ? <Empty /> : (
          <TableWrap><table className="w-full border-collapse bg-white">
            <thead><tr><th className={thCls}>Data</th><th className={thCls}>Caixa</th><th className={thCls}>Entradas</th><th className={thCls}>Saídas</th><th className={thCls}>Saldo do dia</th><th className={thCls}>Lançamentos</th></tr></thead>
            <tbody>{days.map((d) => (
              <tr key={String(d.date)} className="border-t border-slate-100">
                <td className={tdCls}>{fmtDate(String(d.date))}</td>
                <td className={tdCls}>{(d.status as string[]).map((s, i) => <span key={i} className="mr-1"><CashStatusBadge status={s} /></span>)}</td>
                <td className={`${tdCls} text-right text-emerald-700`}>{brl(Number(d.entradas))}</td>
                <td className={`${tdCls} text-right text-red-700`}>{brl(Number(d.saidas))}</td>
                <td className={`${tdCls} text-right font-bold`}>{brl(Number(d.saldo))}</td>
                <td className={`${tdCls} text-center`}>{String(d.count)}</td>
              </tr>))}</tbody>
          </table></TableWrap>
        )}
      </>
    );
  }

  if (report === "entradas-saidas" || report === "por-usuario") {
    const users = (data.users as Any[]) ?? [];
    const byOp = (data.byOperation as Any[]) ?? [];
    return (
      <>
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
          <Stat label="Entradas" value={totals.entradas} tone="green" />
          <Stat label="Saídas" value={totals.saidas} tone="red" />
          <Stat label="Lançamentos" value={String(totals.count)} tone="blue" />
        </div>
        {report === "por-usuario" && users.length > 0 && (
          <Card className="mb-4 p-4">
            <TableWrap><table className="w-full border-collapse bg-white">
              <thead><tr><th className={thCls}>Usuário</th><th className={thCls}>Lançamentos</th><th className={thCls}>Ajustes</th><th className={thCls}>Entradas</th><th className={thCls}>Saídas</th></tr></thead>
              <tbody>{users.map((u) => (
                <tr key={String(u.user)} className="border-t border-slate-100"><td className={`${tdCls} font-semibold`}>{String(u.user)}</td><td className={tdCls}>{String(u.count)}</td><td className={tdCls}>{String(u.ajustes)}</td><td className={`${tdCls} text-emerald-700`}>{brl(Number(u.entradas))}</td><td className={`${tdCls} text-red-700`}>{brl(Number(u.saidas))}</td></tr>
              ))}</tbody>
            </table></TableWrap>
          </Card>
        )}
        {report === "entradas-saidas" && byOp.length > 0 && (
          <div className="mb-4 flex flex-wrap gap-2">{byOp.map((o, i) => <Badge key={i} tone={o.type === "entrada" ? "green" : "red"}>{String(o.operation)}: {brl(Number(o.total))} ({String(o.count)})</Badge>)}</div>
        )}
        {rows.length === 0 ? <Empty /> : (
          <TableWrap><table className="w-full border-collapse bg-white">
            <thead><tr><th className={thCls}>Data/hora</th><th className={thCls}>Tipo</th><th className={thCls}>Categoria</th><th className={thCls}>Descrição</th><th className={thCls}>Forma</th><th className={thCls}>Usuário</th><th className={thCls}>Valor</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={String(r.id)} className={`border-t border-slate-100 ${r.kind === "ajuste" ? "bg-amber-50/60" : ""}`}>
                <td className={tdCls}>{fmtDate(String(r.businessDate))}<p className="text-[11px] text-slate-500">{new Date(String(r.createdAt)).toLocaleTimeString("pt-BR")}</p></td>
                <td className={tdCls}><Badge tone={r.type === "entrada" ? "green" : "red"}>{r.type === "entrada" ? "Entrada" : "Saída"}</Badge>{r.kind === "ajuste" && <span className="ml-1"><Badge tone="amber">ajuste</Badge></span>}</td>
                <td className={tdCls}>{String(r.operation)}<p className="text-[11px] text-slate-500">{String(r.category)}</p></td>
                <td className={`${tdCls} max-w-xs whitespace-normal`}>{String(r.description)}{r.justification ? <p className="text-[11px] text-amber-700">{String(r.justification)}</p> : null}</td>
                <td className={tdCls}>{String(r.method)}</td>
                <td className={tdCls}>{String(r.user)}</td>
                <td className={`${tdCls} text-right font-bold ${r.type === "entrada" ? "text-emerald-700" : "text-red-700"}`}>{brl(Number(r.amount))}</td>
              </tr>))}</tbody>
          </table></TableWrap>
        )}
      </>
    );
  }

  if (report === "fechamentos" || report === "diferencas") {
    return (
      <>
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Caixas" value={String(totals.sessions)} tone="navy" sub={`${totals.closed} fechado(s)`} />
          <Stat label="Diferença líquida" value={totals.differences} tone={Math.abs(totals.differences) < 0.01 ? "green" : "red"} />
          <Stat label="Faltas" value={totals.shortages} tone="red" />
          <Stat label="Sobras" value={totals.surpluses} tone="gold" />
        </div>
        {rows.length === 0 ? <Empty message={report === "diferencas" ? "Nenhuma diferença de caixa no período." : "Nenhum caixa no período."} /> : (
          <TableWrap><table className="w-full border-collapse bg-white">
            <thead><tr><th className={thCls}>Data</th><th className={thCls}>Situação</th><th className={thCls}>Inicial</th><th className={thCls}>Entradas</th><th className={thCls}>Saídas</th><th className={thCls}>Esperado</th><th className={thCls}>Contado</th><th className={thCls}>Diferença</th><th className={thCls}>Justificativa</th><th className={thCls}>Responsáveis</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={String(r.id)} className="border-t border-slate-100">
                <td className={`${tdCls} font-semibold`}>{fmtDate(String(r.businessDate))}<p className="text-[11px] font-normal text-slate-500">{String(r.account)}</p></td>
                <td className={tdCls}><CashStatusBadge status={String(r.status)} /></td>
                <td className={`${tdCls} text-right`}>{brl(Number(r.opening))}</td>
                <td className={`${tdCls} text-right text-emerald-700`}>{brl(Number(r.totalIn))}</td>
                <td className={`${tdCls} text-right text-red-700`}>{brl(Number(r.totalOut))}</td>
                <td className={`${tdCls} text-right font-bold`}>{brl(Number(r.expected))}</td>
                <td className={`${tdCls} text-right`}>{r.counted === null ? "—" : brl(Number(r.counted))}</td>
                <td className={tdCls}><DifferenceBadge value={r.difference as number | null} /></td>
                <td className={`${tdCls} max-w-xs whitespace-normal text-xs`}>{String(r.justification ?? "—")}</td>
                <td className={`${tdCls} text-xs`}>Abriu: {String(r.openedBy)}<br />Fechou: {String(r.closedBy ?? "—")}</td>
              </tr>))}</tbody>
          </table></TableWrap>
        )}
      </>
    );
  }

  if (report === "extratos") {
    return (
      <>
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat label="Arquivos" value={String(totals.files)} tone="navy" />
          <Stat label="Identificadas" value={String(totals.detected)} tone="blue" />
          <Stat label="Importadas" value={String(totals.imported)} tone="green" />
          <Stat label="Duplicadas" value={String(totals.duplicates)} tone="red" />
          <Stat label="Com erro" value={String(totals.errors)} tone="gold" />
        </div>
        {rows.length === 0 ? <Empty /> : (
          <TableWrap><table className="w-full border-collapse bg-white">
            <thead><tr><th className={thCls}>Arquivo</th><th className={thCls}>Data/hora</th><th className={thCls}>Usuário</th><th className={thCls}>Conta</th><th className={thCls}>Ident.</th><th className={thCls}>Import.</th><th className={thCls}>Ignor.</th><th className={thCls}>Dupl.</th><th className={thCls}>Situação</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={String(r.id)} className="border-t border-slate-100">
                <td className={`${tdCls} max-w-[200px] truncate`} title={String(r.fileName)}>{String(r.fileName)}</td>
                <td className={tdCls}>{fmtDateTime(String(r.createdAt))}</td>
                <td className={tdCls}>{String(r.user)}</td>
                <td className={tdCls}>{String(r.account)}</td>
                <td className={`${tdCls} text-center`}>{String(r.detected)}</td>
                <td className={`${tdCls} text-center`}>{String(r.imported)}</td>
                <td className={`${tdCls} text-center`}>{String(r.ignored)}</td>
                <td className={`${tdCls} text-center`}>{String(r.duplicates)}</td>
                <td className={tdCls}><ImportStatusBadge status={String(r.status)} /></td>
              </tr>))}</tbody>
          </table></TableWrap>
        )}
      </>
    );
  }

  if (report === "conciliacao") {
    const accs = (data.accounts as Any[]) ?? [];
    if (!accs.length) return <Empty message="Nenhuma conta bancária." />;
    return (
      <div className="space-y-4">
        {accs.map((a) => {
          const pend = a.pendingInBank as Any[];
          const only = a.onlyInSystem as Any[];
          const last = a.lastStatementBalance as Any | null;
          const balDiff = last ? Math.round((Number(a.systemBalanceAtEnd) - Number(last.value)) * 100) / 100 : null;
          return (
            <Card key={String(a.accountId)} className="p-4">
              <h3 className="mb-3 text-sm font-bold text-[#1b2547]">{String(a.account)}</h3>
              <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Linhas no extrato" value={String(a.statementLines)} tone="navy" sub={`${a.reconciled} conciliada(s)`} />
                <Stat label="Extrato: entradas / saídas" value={`${brl(Number(a.statementIn))} / ${brl(Number(a.statementOut))}`} tone="blue" />
                <Stat label="Sistema: entradas / saídas" value={`${brl(Number(a.systemIn))} / ${brl(Number(a.systemOut))}`} tone="purple" />
                <Stat label="Saldo extrato × sistema" value={last ? `${brl(Number(last.value))} × ${brl(Number(a.systemBalanceAtEnd))}` : "—"} tone={balDiff === null || Math.abs(balDiff) < 0.01 ? "green" : "red"} sub={last ? `extrato em ${fmtDate(String(last.date))}${balDiff !== null && Math.abs(balDiff) >= 0.01 ? ` · diferença ${brl(balDiff)}` : ""}` : "sem saldo no extrato"} />
              </div>
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                <div>
                  <p className="mb-1 text-xs font-bold uppercase text-red-700">No extrato, sem lançamento no sistema ({pend.length})</p>
                  {pend.length === 0 ? <Empty message="Tudo conciliado." /> : (
                    <TableWrap><table className="w-full border-collapse bg-white"><tbody>{pend.map((l) => (
                      <tr key={String(l.id)} className="border-t border-slate-100"><td className={tdCls}>{fmtDate(String(l.date))}</td><td className={`${tdCls} max-w-[220px] truncate`} title={String(l.description)}>{String(l.description)}</td><td className={tdCls}><Badge tone="slate">{String(l.status)}</Badge></td><td className={`${tdCls} text-right ${l.type === "entrada" ? "text-emerald-700" : "text-red-700"}`}>{brl(Number(l.amount))}</td></tr>
                    ))}</tbody></table></TableWrap>
                  )}
                </div>
                <div>
                  <p className="mb-1 text-xs font-bold uppercase text-amber-700">Somente no sistema ({only.length})</p>
                  {only.length === 0 ? <Empty message="Nenhum." /> : (
                    <TableWrap><table className="w-full border-collapse bg-white"><tbody>{only.map((t) => (
                      <tr key={String(t.id)} className="border-t border-slate-100"><td className={tdCls}>{fmtDate(String(t.date))}</td><td className={`${tdCls} max-w-[220px] truncate`} title={String(t.description)}>#{String(t.id)} {String(t.description)}</td><td className={`${tdCls} text-right ${t.type === "entrada" ? "text-emerald-700" : "text-red-700"}`}>{brl(Number(t.amount))}</td></tr>
                    ))}</tbody></table></TableWrap>
                  )}
                </div>
              </div>
            </Card>
          );
        })}
      </div>
    );
  }

  if (report === "auditoria") {
    const logs = (data.logs as Any[]) ?? [];
    if (!logs.length) return <Empty message="Sem registros no período." />;
    return (
      <TableWrap><table className="w-full border-collapse bg-white">
        <thead><tr><th className={thCls}>Data/hora</th><th className={thCls}>Usuário</th><th className={thCls}>Ação</th><th className={thCls}>Registro</th><th className={thCls}>Anterior → Novo</th><th className={thCls}>Justificativa</th></tr></thead>
        <tbody>{logs.map((l) => (
          <tr key={String(l.id)} className="border-t border-slate-100 align-top">
            <td className={tdCls}>{fmtDateTime(String(l.createdAt))}</td>
            <td className={tdCls}>{String(l.userName)}</td>
            <td className={tdCls}><Badge tone={String(l.action).includes("adjust") || String(l.action).includes("close") ? "amber" : "slate"}>{String(l.action)}</Badge></td>
            <td className={tdCls}>{String(l.tableName ?? "—")} #{String(l.recordId ?? "")}</td>
            <td className="max-w-md px-3 py-2 text-[11px] text-slate-600">
              {l.oldData ? <details><summary className="cursor-pointer text-slate-500">anterior</summary><pre className="whitespace-pre-wrap break-all">{String(l.oldData)}</pre></details> : null}
              {l.newData ? <details><summary className="cursor-pointer text-slate-500">novo</summary><pre className="whitespace-pre-wrap break-all">{String(l.newData)}</pre></details> : null}
            </td>
            <td className={`${tdCls} max-w-xs whitespace-normal text-xs`}>{String(l.justification ?? "—")}</td>
          </tr>))}</tbody>
      </table></TableWrap>
    );
  }
  return null;
}
