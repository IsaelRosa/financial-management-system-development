"use client";

import { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Btn, Card, Empty, Field, Modal, PageHeader, Stat, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { api, useCatalog, useUser } from "@/lib/client";
import { brl, monthShort } from "@/lib/format";
import { exportExcel, exportPDF } from "@/lib/export";
import { AlertTriangle, FileDown, FileSpreadsheet, Plus } from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from "recharts";

type Row = {
  id: number; code: string | null; name: string; type: string; groupName: string | null;
  months: { mes: number; orcado: number; realizado: number; diferenca: number; percentual: number }[];
  orcTotal: number; realTotal: number; diferenca: number; percentual: number;
};

type Data = {
  rows: Row[];
  monthly: { mes: number; orcReceitas: number; realReceitas: number; orcDespesas: number; realDespesas: number }[];
  totals: { totOrcRec: number; totRealRec: number; totOrcDes: number; totRealDes: number; resultadoOrc: number; resultadoReal: number };
  alerts: { level: string; message: string }[];
};

export default function OrcamentoPage() {
  const { catalog } = useCatalog();
  const { user } = useUser();
  const canWrite = user?.role === "admin" || user?.role === "financeiro";
  const [year, setYear] = useState(new Date().getFullYear());
  const [entityId, setEntityId] = useState("");
  const [tab, setTab] = useState<"receita" | "despesa">("receita");
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState({ chartAccountId: "", month: "1", budgetedAmount: "", replicate: false });
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ year: String(year) });
      if (entityId) p.set("entityId", entityId);
      const d = await api(`/api/budgets?${p.toString()}`);
      setData(d);
    } catch {}
    finally { setLoading(false); }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [year, entityId]);

  async function save() {
    setError("");
    try {
      await api("/api/budgets", {
        method: "POST",
        body: JSON.stringify({
          year,
          chartAccountId: Number(form.chartAccountId),
          month: Number(form.month),
          budgetedAmount: Number(form.budgetedAmount),
          entityId: entityId ? Number(entityId) : null,
          replicate: form.replicate,
        }),
      });
      setShowModal(false);
      setForm({ chartAccountId: "", month: "1", budgetedAmount: "", replicate: false });
      load();
    } catch (e: unknown) { setError(e instanceof Error ? e.message : "Erro ao salvar."); }
  }

  function handleExport(kind: "pdf" | "excel") {
    if (!data) return;
    const head = ["Conta", "Tipo", "Orçado", "Realizado", "Diferença", "% Exec."];
    const body = data.rows.map((r) => [r.name, r.type === "receita" ? "Receita" : "Despesa", brl(r.orcTotal), brl(r.realTotal), brl(r.diferenca), `${r.percentual.toFixed(1)}%`]);
    if (kind === "excel") {
      exportExcel(`orcamento-${year}.xlsx`, [
        { name: "Orçamento", rows: data.rows.map((r) => ({ Conta: r.name, Tipo: r.type, Orçado: r.orcTotal, Realizado: r.realTotal, Diferença: r.diferenca, Execução: `${r.percentual.toFixed(1)}%` })) },
      ]);
    } else {
      exportPDF({
        filename: `orcamento-${year}.pdf`,
        title: `Orçamento × Realizado — ${year}`,
        meta: [
          `Receitas orçadas: ${brl(data.totals.totOrcRec)} · realizadas: ${brl(data.totals.totRealRec)}`,
          `Despesas orçadas: ${brl(data.totals.totOrcDes)} · realizadas: ${brl(data.totals.totRealDes)}`,
          `Resultado esperado: ${brl(data.totals.resultadoOrc)} · realizado: ${brl(data.totals.resultadoReal)}`,
        ],
        sections: [{ title: "Execução por conta", head, body }],
      });
    }
  }

  const rows = (data?.rows ?? []).filter((r) => r.type === tab);
  const chartData = (data?.monthly ?? []).map((m) => ({
    name: monthShort(m.mes),
    "Orç.Rec": m.orcReceitas, "Real.Rec": m.realReceitas, "Orç.Des": m.orcDespesas, "Real.Des": m.realDespesas,
  }));
  const years = Array.from({ length: 7 }, (_, i) => new Date().getFullYear() - 3 + i);

  return (
    <AppShell>
      <PageHeader
        title={`Orçamento e Metas — ${year}`}
        subtitle="Planejamento anual por categoria com acompanhamento do realizado"
        actions={
          <>
            <Btn variant="outline" onClick={() => handleExport("excel")}><FileSpreadsheet className="h-4 w-4" /> Excel</Btn>
            <Btn variant="outline" onClick={() => handleExport("pdf")}><FileDown className="h-4 w-4" /> PDF</Btn>
            {canWrite && <Btn onClick={() => setShowModal(true)}><Plus className="h-4 w-4" /> Lançar orçamento</Btn>}
          </>
        }
      />
      <Card className="mb-4 p-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Ano">
            <select className={inputCls} value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </Field>
          <Field label="Entidade">
            <select className={inputCls} value={entityId} onChange={(e) => setEntityId(e.target.value)}>
              <option value="">Todas</option>
              {catalog.entities.map((e) => <option key={e.id} value={e.id}>{e.shortName || e.name}</option>)}
            </select>
          </Field>
        </div>
      </Card>

      {loading || !data ? <Empty message="Carregando orçamento…" /> : (
        <>
          {(data.alerts ?? []).length > 0 && (
            <Card className="mb-4 border-l-4 border-l-amber-500 p-4">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-600" />
                <h3 className="text-sm font-bold text-slate-800">Alertas de execução</h3>
              </div>
              <ul className="mt-2 space-y-1 text-sm text-slate-600">
                {data.alerts.map((a, i) => <li key={i}>• {a.message}</li>)}
              </ul>
            </Card>
          )}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Stat label="Receitas orçadas" value={data.totals.totOrcRec} tone="navy" sub={`Realizado: ${brl(data.totals.totRealRec)}`} />
            <Stat label="Despesas orçadas" value={data.totals.totOrcDes} tone="navy" sub={`Realizado: ${brl(data.totals.totRealDes)}`} />
            <Stat label="Resultado esperado" value={data.totals.resultadoOrc} tone={data.totals.resultadoOrc >= 0 ? "green" : "red"} sub={`Realizado: ${brl(data.totals.resultadoReal)}`} />
          </div>

          <Card className="mt-4 p-4">
            <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Previsto × realizado por mês</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" fontSize={11} />
                  <YAxis fontSize={11} tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v))} />
                  <Tooltip formatter={(v) => brl(Number(v))} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="Orç.Rec" fill="#93c5fd" />
                  <Bar dataKey="Real.Rec" fill="#10b981" />
                  <Bar dataKey="Orç.Des" fill="#fca5a5" />
                  <Bar dataKey="Real.Des" fill="#ef4444" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div className="mt-4 flex gap-2">
            <Btn variant={tab === "receita" ? "primary" : "outline"} onClick={() => setTab("receita")}>Receitas</Btn>
            <Btn variant={tab === "despesa" ? "primary" : "outline"} onClick={() => setTab("despesa")}>Despesas</Btn>
          </div>

          <Card className="mt-3 p-4">
            <TableWrap>
              <table className="w-full border-collapse bg-white">
                <thead><tr>
                  <th className={thCls}>Conta</th><th className={thCls}>Orçado</th><th className={thCls}>Realizado</th>
                  <th className={thCls}>Diferença</th><th className={thCls}>% Exec.</th><th className={thCls}>Jan–Dez (R/O)</th>
                </tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-t border-slate-100">
                      <td className={tdCls}><span className="font-semibold">{r.name}</span><span className="block text-[11px] text-slate-400">{r.groupName ?? ""}</span></td>
                      <td className={`${tdCls} text-right`}>{brl(r.orcTotal)}</td>
                      <td className={`${tdCls} text-right font-semibold`}>{brl(r.realTotal)}</td>
                      <td className={`${tdCls} text-right font-bold ${r.diferenca >= 0 ? (tab === "receita" ? "text-emerald-700" : "text-red-700") : (tab === "receita" ? "text-red-700" : "text-emerald-700")}`}>{brl(r.diferenca)}</td>
                      <td className={tdCls}>
                        <div className="flex items-center gap-2">
                          <div className="h-2 w-20 overflow-hidden rounded bg-slate-100">
                            <div className={`h-full ${r.percentual > 100 && tab === "despesa" ? "bg-red-500" : "bg-emerald-500"}`} style={{ width: `${Math.min(100, r.percentual)}%` }} />
                          </div>
                          <span className="text-xs font-bold">{r.percentual.toFixed(0)}%</span>
                        </div>
                      </td>
                      <td className={tdCls}>
                        <div className="flex gap-1">
                          {r.months.map((m) => (
                            <span key={m.mes} title={`${monthShort(m.mes)}: orçado ${brl(m.orcado)} · realizado ${brl(m.realizado)}`}
                              className={`flex h-6 w-6 items-center justify-center rounded text-[9px] font-bold ${m.orcado > 0 ? (m.realizado >= m.orcado ? (tab === "receita" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800") : "bg-amber-100 text-amber-800") : m.realizado > 0 ? "bg-slate-200 text-slate-600" : "bg-slate-50 text-slate-300"}`}>
                              {m.mes}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </Card>
        </>
      )}

      {showModal && (
        <Modal title="Lançar meta orçamentária" onClose={() => setShowModal(false)}>
          <div className="space-y-3">
            <Field label="Conta analítica *">
              <select className={inputCls} value={form.chartAccountId} onChange={(e) => setForm({ ...form, chartAccountId: e.target.value })}>
                <option value="">Selecione…</option>
                <optgroup label="Receitas">
                  {catalog.chartAccounts.filter((c) => c.active && c.type === "receita").map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </optgroup>
                <optgroup label="Despesas">
                  {catalog.chartAccounts.filter((c) => c.active && c.type === "despesa").map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </optgroup>
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Mês">
                <select className={inputCls} value={form.month} onChange={(e) => setForm({ ...form, month: e.target.value })}>
                  {Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{monthShort(i + 1)}</option>)}
                </select>
              </Field>
              <Field label="Valor orçado (R$) *"><input type="number" step="0.01" min="0" className={inputCls} value={form.budgetedAmount} onChange={(e) => setForm({ ...form, budgetedAmount: e.target.value })} /></Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.replicate} onChange={(e) => setForm({ ...form, replicate: e.target.checked })} /> Replicar este valor para os 12 meses</label>
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setShowModal(false)}>Cancelar</Btn>
              <Btn onClick={save}>Salvar meta</Btn>
            </div>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}
