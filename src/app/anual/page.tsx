"use client";

import { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { Btn, Card, Empty, Field, PageHeader, Stat, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { api, useCatalog } from "@/lib/client";
import { brl, monthShort } from "@/lib/format";
import { exportExcel, exportPDF } from "@/lib/export";
import { FileDown, FileSpreadsheet } from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, LineChart, Line } from "recharts";

type AnnualRow = { mes: number; abertura: number; receitas: number; despesas: number; resultado: number; acumulado: number; caixa: number; banco: number };

export default function AnualPage() {
  const { catalog } = useCatalog();
  const [year, setYear] = useState(new Date().getFullYear());
  const [entityId, setEntityId] = useState("");
  const [rows, setRows] = useState<AnnualRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const p = new URLSearchParams({ year: String(year), from: `${year}-01-01`, to: `${year}-12-31` });
    if (entityId) p.set("entityId", entityId);
    api(`/api/reports?${p.toString()}`).then((d) => setRows(d.annual)).catch(() => {}).finally(() => setLoading(false));
  }, [year, entityId]);

  const totRec = rows.reduce((a, r) => a + r.receitas, 0);
  const totDes = rows.reduce((a, r) => a + r.despesas, 0);
  const aberturaAno = rows[0]?.abertura ?? 0;
  const acumuladoFinal = rows[11]?.acumulado ?? 0;

  const chartData = rows.map((r) => ({ name: monthShort(r.mes), Receitas: r.receitas, Despesas: r.despesas }));
  const accData = rows.map((r) => ({ name: monthShort(r.mes), Acumulado: r.acumulado, Caixa: r.caixa, Banco: r.banco }));

  function handleExport(kind: "pdf" | "excel") {
    const head = ["Mês", "Saldo anterior", "Receitas", "Despesas", "Resultado", "Saldo acumulado", "Caixa", "Banco"];
    const body = rows.map((r) => [
      monthShort(r.mes), brl(r.abertura), brl(r.receitas), brl(r.despesas), brl(r.resultado), brl(r.acumulado), brl(r.caixa), brl(r.banco),
    ]);
    if (kind === "excel") {
      exportExcel(`controle-anual-${year}.xlsx`, [
        { name: `Anual ${year}`, rows: rows.map((r) => ({ Mês: r.mes, "Saldo anterior": r.abertura, Receitas: r.receitas, Despesas: r.despesas, Resultado: r.resultado, Acumulado: r.acumulado, Caixa: r.caixa, Banco: r.banco })) },
      ]);
    } else {
      exportPDF({
        filename: `controle-anual-${year}.pdf`,
        title: `Controle Anual — Prestação de Contas ${year}`,
        meta: [`Saldo inicial do ano: ${brl(aberturaAno)}`, `Receitas: ${brl(totRec)}`, `Despesas: ${brl(totDes)}`, `Saldo final: ${brl(acumuladoFinal)}`],
        sections: [{ title: "Consolidado mensal", head, body }],
      });
    }
  }

  const years = Array.from({ length: 7 }, (_, i) => new Date().getFullYear() - 3 + i);

  return (
    <AppShell>
      <PageHeader
        title={`Controle Anual — Prestação de Contas ${year}`}
        subtitle="Os 12 meses do exercício: saldo anterior, receitas, despesas, resultado e acumulado"
        actions={
          <>
            <Btn variant="outline" onClick={() => handleExport("excel")}><FileSpreadsheet className="h-4 w-4" /> Excel</Btn>
            <Btn variant="outline" onClick={() => handleExport("pdf")}><FileDown className="h-4 w-4" /> PDF</Btn>
          </>
        }
      />
      <Card className="mb-4 p-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Exercício financeiro">
            <select className={inputCls} value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </Field>
          <Field label="Entidade">
            <select className={inputCls} value={entityId} onChange={(e) => setEntityId(e.target.value)}>
              <option value="">Todas (consolidado)</option>
              {catalog.entities.map((e) => <option key={e.id} value={e.id}>{e.shortName || e.name}</option>)}
            </select>
          </Field>
        </div>
      </Card>

      {loading ? <Empty message="Carregando exercício…" /> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Saldo inicial do ano" value={aberturaAno} tone="navy" />
            <Stat label="Receitas do ano" value={totRec} tone="green" />
            <Stat label="Despesas do ano" value={totDes} tone="red" />
            <Stat label="Saldo acumulado final" value={acumuladoFinal} tone="gold" />
          </div>

          <Card className="mt-4 p-4">
            <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Receitas × despesas por mês</h3>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" fontSize={11} />
                  <YAxis fontSize={11} tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v))} />
                  <Tooltip formatter={(v) => brl(Number(v))} />
                  <Legend />
                  <Bar dataKey="Receitas" fill="#10b981" />
                  <Bar dataKey="Despesas" fill="#ef4444" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card className="mt-4 p-4">
            <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Saldo acumulado · caixa × banco</h3>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={accData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" fontSize={11} />
                  <YAxis fontSize={11} tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v))} />
                  <Tooltip formatter={(v) => brl(Number(v))} />
                  <Legend />
                  <Line type="monotone" dataKey="Acumulado" stroke="#1b2547" strokeWidth={2} />
                  <Line type="monotone" dataKey="Caixa" stroke="#c9a227" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="Banco" stroke="#0ea5e9" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card className="mt-4 p-4">
            <TableWrap>
              <table className="w-full border-collapse bg-white">
                <thead><tr>
                  <th className={thCls}>Mês</th><th className={thCls}>Saldo anterior</th><th className={thCls}>Receitas</th>
                  <th className={thCls}>Despesas</th><th className={thCls}>Resultado</th><th className={thCls}>Acumulado</th>
                  <th className={thCls}>Caixa físico</th><th className={thCls}>Bancos</th>
                </tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.mes} className="border-t border-slate-100 hover:bg-slate-50">
                      <td className={`${tdCls} font-semibold`}>{monthShort(r.mes)}</td>
                      <td className={`${tdCls} text-right`}>{brl(r.abertura)}</td>
                      <td className={`${tdCls} text-right text-emerald-700`}>{brl(r.receitas)}</td>
                      <td className={`${tdCls} text-right text-red-700`}>{brl(r.despesas)}</td>
                      <td className={`${tdCls} text-right font-bold ${r.resultado >= 0 ? "text-emerald-700" : "text-red-700"}`}>{brl(r.resultado)}</td>
                      <td className={`${tdCls} text-right font-bold`}>{brl(r.acumulado)}</td>
                      <td className={`${tdCls} text-right`}>{brl(r.caixa)}</td>
                      <td className={`${tdCls} text-right`}>{brl(r.banco)}</td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-[#1b2547] bg-slate-50 font-bold">
                    <td className={tdCls}>TOTAL</td>
                    <td className={`${tdCls} text-right`}>{brl(aberturaAno)}</td>
                    <td className={`${tdCls} text-right text-emerald-700`}>{brl(totRec)}</td>
                    <td className={`${tdCls} text-right text-red-700`}>{brl(totDes)}</td>
                    <td className={`${tdCls} text-right`}>{brl(totRec - totDes)}</td>
                    <td className={`${tdCls} text-right`}>{brl(acumuladoFinal)}</td>
                    <td className={`${tdCls} text-right`}>{brl(rows[11]?.caixa ?? 0)}</td>
                    <td className={`${tdCls} text-right`}>{brl(rows[11]?.banco ?? 0)}</td>
                  </tr>
                </tbody>
              </table>
            </TableWrap>
          </Card>
        </>
      )}
    </AppShell>
  );
}
