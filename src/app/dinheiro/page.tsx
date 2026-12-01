"use client";

import { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Btn, Card, Empty, Field, Modal, PageHeader, Stat, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { api, useCatalog, useUser } from "@/lib/client";
import { brl, fmtDate, monthName, todayISO } from "@/lib/format";
import { exportExcel, exportPDF } from "@/lib/export";
import { FileDown, FileSpreadsheet, Lock } from "lucide-react";

type CashData = {
  abertura: number; entradas: number; saidas: number; fechamento: number;
  daily: { dia: number; data: string; entradas: number; saidas: number; saldo: number }[];
  movements: { id: number; date: string; type: string; description: string; amount: string }[];
  closings: { id: number; date: string; systemNum: number; countedNum: number; diffNum: number; justification: string | null; responsible: string | null }[];
  caixaAccounts: { id: number; name: string }[];
};

export default function DinheiroPage() {
  const { catalog } = useCatalog();
  const { user } = useUser();
  const canWrite = user?.role === "admin" || user?.role === "financeiro";

  const [year, setYear] = useState(new Date().getFullYear());
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [accountId, setAccountId] = useState("");
  const [data, setData] = useState<CashData | null>(null);
  const [loading, setLoading] = useState(true);

  const [showClose, setShowClose] = useState(false);
  const [closeForm, setCloseForm] = useState({ date: todayISO(), countedValue: "", justification: "", responsible: "" });
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ year: String(year), month: String(month) });
      if (accountId) p.set("accountId", accountId);
      const d = await api(`/api/cash?${p.toString()}`);
      setData(d);
    } catch {}
    finally { setLoading(false); }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [year, month, accountId]);

  const caixaOpts = data?.caixaAccounts?.length ? data.caixaAccounts : catalog.financialAccounts.filter((a) => a.type === "caixa");

  async function saveClosing() {
    setError("");
    try {
      const accId = accountId ? Number(accountId) : caixaOpts[0]?.id;
      if (!accId) throw new Error("Selecione uma conta caixa.");
      // system balance on that date: find daily
      const day = Number(closeForm.date.slice(8, 10));
      const sameMonth = closeForm.date.slice(0, 7) === `${year}-${String(month).padStart(2, "0")}`;
      const system = sameMonth ? data?.daily?.find((d) => d.dia === day)?.saldo ?? 0 : data?.fechamento ?? 0;
      await api("/api/cash", {
        method: "POST",
        body: JSON.stringify({
          date: closeForm.date,
          financialAccountId: accId,
          systemBalance: system,
          countedValue: Number(closeForm.countedValue),
          justification: closeForm.justification,
          responsible: closeForm.responsible || user?.name,
        }),
      });
      setShowClose(false);
      setCloseForm({ date: todayISO(), countedValue: "", justification: "", responsible: "" });
      load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Erro ao salvar.");
    }
  }

  function handleExport(kind: "pdf" | "excel") {
    if (!data) return;
    const head = ["Dia", "Data", "Entradas", "Saídas", "Saldo"];
    const body = data.daily.map((d) => [String(d.dia), fmtDate(d.data), brl(d.entradas), brl(d.saidas), brl(d.saldo)]);
    const movHead = ["Data", "Tipo", "Descrição", "Valor"];
    const movBody = data.movements.map((m) => [fmtDate(m.date), m.type === "entrada" ? "Entrada" : "Saída", m.description, brl(Number(m.amount))]);
    if (kind === "excel") {
      exportExcel(`dinheiro-${year}-${month}.xlsx`, [
        { name: "Diário", rows: data.daily.map((d) => ({ Dia: d.dia, Data: d.data, Entradas: d.entradas, Saídas: d.saidas, Saldo: d.saldo })) },
        { name: "Movimentos", rows: data.movements.map((m) => ({ Data: m.date, Tipo: m.type, Descrição: m.description, Valor: Number(m.amount) })) },
      ]);
    } else {
      exportPDF({
        filename: `dinheiro-${year}-${month}.pdf`,
        title: `Fluxo de Caixa — Dinheiro Físico · ${monthName(month)}/${year}`,
        meta: [`Saldo inicial: ${brl(data.abertura)}`, `Entradas: ${brl(data.entradas)}`, `Saídas: ${brl(data.saidas)}`, `Saldo final: ${brl(data.fechamento)}`],
        sections: [
          { title: "Movimento diário", head, body },
          { title: "Lançamentos do mês", head: movHead, body: movBody },
        ],
      });
    }
  }

  const years = Array.from({ length: 7 }, (_, i) => new Date().getFullYear() - 3 + i);

  return (
    <AppShell>
      <PageHeader
        title="Dinheiro Físico — Caixa em Espécie"
        subtitle="Saldo inicial + entradas − saídas · o fechamento é transferido automaticamente ao mês seguinte"
        actions={
          <>
            <Btn variant="outline" onClick={() => handleExport("excel")}><FileSpreadsheet className="h-4 w-4" /> Excel</Btn>
            <Btn variant="outline" onClick={() => handleExport("pdf")}><FileDown className="h-4 w-4" /> PDF</Btn>
            {canWrite && <Btn variant="gold" onClick={() => setShowClose(true)}><Lock className="h-4 w-4" /> Fechamento diário</Btn>}
          </>
        }
      />
      <Card className="mb-4 p-4">
        <div className="grid grid-cols-3 gap-3">
          <Field label="Ano">
            <select className={inputCls} value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </Field>
          <Field label="Mês">
            <select className={inputCls} value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{monthName(i + 1)}</option>)}
            </select>
          </Field>
          <Field label="Conta caixa">
            <select className={inputCls} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Todas as caixas</option>
              {caixaOpts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
        </div>
      </Card>

      {loading || !data ? <Empty message="Carregando caixa…" /> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Saldo inicial do mês" value={data.abertura} tone="navy" sub="Fechamento do mês anterior" />
            <Stat label="Entradas do mês" value={data.entradas} tone="green" />
            <Stat label="Saídas do mês" value={data.saidas} tone="red" />
            <Stat label="Saldo final" value={data.fechamento} tone="gold" sub="Inicial + entradas − saídas" />
          </div>

          <Card className="mt-4 p-4">
            <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Movimentação por dia · {monthName(month)}/{year}</h3>
            <TableWrap>
              <table className="w-full border-collapse bg-white">
                <thead><tr><th className={thCls}>Dia</th><th className={thCls}>Data</th><th className={thCls}>Entradas</th><th className={thCls}>Saídas</th><th className={thCls}>Saldo do dia</th><th className={thCls}>Fechamento</th></tr></thead>
                <tbody>
                  {data.daily.map((d) => {
                    const cl = data.closings.find((c) => c.date === d.data);
                    return (
                      <tr key={d.dia} className="border-t border-slate-100 hover:bg-slate-50">
                        <td className={tdCls}>{d.dia}</td>
                        <td className={tdCls}>{fmtDate(d.data)}</td>
                        <td className={`${tdCls} text-right text-emerald-700`}>{d.entradas > 0 ? brl(d.entradas) : "—"}</td>
                        <td className={`${tdCls} text-right text-red-700`}>{d.saidas > 0 ? brl(d.saidas) : "—"}</td>
                        <td className={`${tdCls} text-right font-bold`}>{brl(d.saldo)}</td>
                        <td className={tdCls}>
                          {cl ? (
                            <span title={`Contado: ${brl(cl.countedNum)} · Diferença: ${brl(cl.diffNum)}${cl.justification ? " · " + cl.justification : ""}`}>
                              <Badge tone={Math.abs(cl.diffNum) < 0.01 ? "green" : "red"}>
                                {Math.abs(cl.diffNum) < 0.01 ? "Conferido" : `Dif. ${brl(cl.diffNum)}`}
                              </Badge>
                            </span>
                          ) : <span className="text-xs text-slate-400">—</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
          </Card>

          <Card className="mt-4 p-4">
            <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Lançamentos do mês ({data.movements.length})</h3>
            {data.movements.length === 0 ? <Empty /> : (
              <TableWrap>
                <table className="w-full border-collapse bg-white">
                  <thead><tr><th className={thCls}>Data</th><th className={thCls}>Tipo</th><th className={thCls}>Descrição</th><th className={thCls}>Valor</th></tr></thead>
                  <tbody>
                    {data.movements.map((m) => (
                      <tr key={m.id} className="border-t border-slate-100">
                        <td className={tdCls}>{fmtDate(m.date)}</td>
                        <td className={tdCls}><Badge tone={m.type === "entrada" ? "green" : "red"}>{m.type === "entrada" ? "Entrada" : "Saída"}</Badge></td>
                        <td className={tdCls}>{m.description}</td>
                        <td className={`${tdCls} text-right font-bold`}>{brl(Number(m.amount))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </Card>
        </>
      )}

      {showClose && (
        <Modal title="Fechamento diário de caixa" onClose={() => setShowClose(false)}>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Data"><input type="date" className={inputCls} value={closeForm.date} onChange={(e) => setCloseForm({ ...closeForm, date: e.target.value })} /></Field>
              <Field label="Valor contado fisicamente (R$)"><input type="number" step="0.01" className={inputCls} value={closeForm.countedValue} onChange={(e) => setCloseForm({ ...closeForm, countedValue: e.target.value })} /></Field>
            </div>
            <Field label="Responsável"><input className={inputCls} value={closeForm.responsible} onChange={(e) => setCloseForm({ ...closeForm, responsible: e.target.value })} placeholder={user?.name ?? ""} /></Field>
            <Field label="Justificativa de divergência (se houver)"><textarea className={inputCls} rows={2} value={closeForm.justification} onChange={(e) => setCloseForm({ ...closeForm, justification: e.target.value })} /></Field>
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setShowClose(false)}>Cancelar</Btn>
              <Btn onClick={saveClosing}>Salvar fechamento</Btn>
            </div>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}
