"use client";

import { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Btn, Card, Empty, Field, PageHeader, Stat, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { api, useCatalog } from "@/lib/client";
import { brl, fmtDate, monthName } from "@/lib/format";
import { exportExcel, exportPDF } from "@/lib/export";
import { FileDown, FileSpreadsheet } from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from "recharts";

type Report = {
  abertura: number; fechamento: number; totRec: number; totDes: number; resultado: number;
  movements: { id: number; date: string; type: string; description: string; chartName: string; accountName: string; walletName: string; amountNum: number }[];
  byCategory: { name: string; receitas: number; despesas: number; resultado: number }[];
  byWallet: { name: string; receitas: number; despesas: number; resultado: number }[];
  byAccount: { name: string; receitas: number; despesas: number; resultado: number; tipo: string }[];
  transfers: { id: number; date: string; description: string | null; fromName: string; toName: string; amountNum: number }[];
};

export default function FluxoCaixaPage() {
  const { catalog } = useCatalog();
  const [year, setYear] = useState(new Date().getFullYear());
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [entityId, setEntityId] = useState("");
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const from = `${year}-${String(month).padStart(2, "0")}-01`;
    const to = `${year}-${String(month).padStart(2, "0")}-${new Date(year, month, 0).getDate()}`;
    const p = new URLSearchParams({ from, to, year: String(year) });
    if (entityId) p.set("entityId", entityId);
    api(`/api/reports?${p.toString()}`).then(setData).catch(() => {}).finally(() => setLoading(false));
  }, [year, month, entityId]);

  const dailyMap = (() => {
    const map = new Map<string, { receitas: number; despesas: number }>();
    for (const m of data?.movements ?? []) {
      const cur = map.get(m.date) ?? { receitas: 0, despesas: 0 };
      if (m.type === "entrada") cur.receitas += m.amountNum;
      else cur.despesas += m.amountNum;
      map.set(m.date, cur);
    }
    return [...map.entries()].sort().map(([date, v]) => ({ name: date.slice(8), Receitas: v.receitas, Despesas: v.despesas }));
  })();

  function handleExport(kind: "pdf" | "excel") {
    if (!data) return;
    const head = ["Data", "Tipo", "Descrição", "Categoria", "Conta", "Carteira", "Valor"];
    const body = data.movements.map((m) => [
      fmtDate(m.date), m.type === "entrada" ? "Entrada" : "Saída", m.description, m.chartName, m.accountName, m.walletName, brl(m.amountNum),
    ]);
    const title = `Fluxo de Caixa — ${monthName(month)}/${year}`;
    if (kind === "excel") {
      exportExcel(`fluxo-caixa-${year}-${month}.xlsx`, [
        { name: "Movimentos", rows: data.movements.map((m) => ({ Data: m.date, Tipo: m.type, Descrição: m.description, Categoria: m.chartName, Conta: m.accountName, Carteira: m.walletName, Valor: m.amountNum })) },
        { name: "Por categoria", rows: data.byCategory.map((c) => ({ Categoria: c.name, Receitas: c.receitas, Despesas: c.despesas, Resultado: c.resultado })) },
        { name: "Por carteira", rows: data.byWallet.map((c) => ({ Carteira: c.name, Receitas: c.receitas, Despesas: c.despesas, Resultado: c.resultado })) },
      ]);
    } else {
      exportPDF({
        filename: `fluxo-caixa-${year}-${month}.pdf`,
        title,
        meta: [`Saldo inicial: ${brl(data.abertura)}`, `Entradas: ${brl(data.totRec)}`, `Saídas: ${brl(data.totDes)}`, `Saldo final: ${brl(data.fechamento)}`],
        sections: [
          { title: "Movimentações do período", head, body },
          { title: "Por categoria", head: ["Categoria", "Receitas", "Despesas", "Resultado"], body: data.byCategory.map((c) => [c.name, brl(c.receitas), brl(c.despesas), brl(c.resultado)]) },
          { title: "Por carteira (destinação)", head: ["Carteira", "Receitas", "Despesas", "Resultado"], body: data.byWallet.map((c) => [c.name, brl(c.receitas), brl(c.despesas), brl(c.resultado)]) },
        ],
      });
    }
  }

  const years = Array.from({ length: 7 }, (_, i) => new Date().getFullYear() - 3 + i);

  return (
    <AppShell>
      <PageHeader
        title="Fluxo de Caixa"
        subtitle="Entradas, saídas e saldo do período — o saldo inicial vem automaticamente do fechamento anterior"
        actions={
          <>
            <Btn variant="outline" onClick={() => handleExport("excel")}><FileSpreadsheet className="h-4 w-4" /> Excel</Btn>
            <Btn variant="outline" onClick={() => handleExport("pdf")}><FileDown className="h-4 w-4" /> PDF</Btn>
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
          <Field label="Entidade">
            <select className={inputCls} value={entityId} onChange={(e) => setEntityId(e.target.value)}>
              <option value="">Todas</option>
              {catalog.entities.map((e) => <option key={e.id} value={e.id}>{e.shortName || e.name}</option>)}
            </select>
          </Field>
        </div>
      </Card>

      {loading || !data ? <Empty message="Carregando fluxo…" /> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label="Saldo inicial" value={data.abertura} tone="navy" />
            <Stat label="Entradas" value={data.totRec} tone="green" />
            <Stat label="Saídas" value={data.totDes} tone="red" />
            <Stat label="Resultado" value={data.resultado} tone={data.resultado >= 0 ? "green" : "red"} />
            <Stat label="Saldo final" value={data.fechamento} tone="gold" sub="Inicial + entradas − saídas" />
          </div>

          <Card className="mt-4 p-4">
            <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Movimento diário</h3>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyMap}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" fontSize={10} />
                  <YAxis fontSize={11} tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v))} />
                  <Tooltip formatter={(v) => brl(Number(v))} />
                  <Legend />
                  <Bar dataKey="Receitas" fill="#10b981" />
                  <Bar dataKey="Despesas" fill="#ef4444" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card className="p-4">
              <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Por categoria</h3>
              <TableWrap>
                <table className="w-full border-collapse bg-white">
                  <thead><tr><th className={thCls}>Categoria</th><th className={thCls}>Receitas</th><th className={thCls}>Despesas</th><th className={thCls}>Resultado</th></tr></thead>
                  <tbody>
                    {data.byCategory.map((c) => (
                      <tr key={c.name} className="border-t border-slate-100">
                        <td className={tdCls}>{c.name}</td>
                        <td className={`${tdCls} text-right text-emerald-700`}>{brl(c.receitas)}</td>
                        <td className={`${tdCls} text-right text-red-700`}>{brl(c.despesas)}</td>
                        <td className={tdCls + " text-right font-bold"}>{brl(c.resultado)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </Card>
            <Card className="p-4">
              <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Por carteira (destinação gerencial)</h3>
              <TableWrap>
                <table className="w-full border-collapse bg-white">
                  <thead><tr><th className={thCls}>Carteira</th><th className={thCls}>Receitas</th><th className={thCls}>Despesas</th><th className={thCls}>Resultado</th></tr></thead>
                  <tbody>
                    {data.byWallet.map((c) => (
                      <tr key={c.name} className="border-t border-slate-100">
                        <td className={tdCls}>{c.name}</td>
                        <td className={`${tdCls} text-right text-emerald-700`}>{brl(c.receitas)}</td>
                        <td className={`${tdCls} text-right text-red-700`}>{brl(c.despesas)}</td>
                        <td className={tdCls + " text-right font-bold"}>{brl(c.resultado)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </Card>
          </div>

          <Card className="mt-4 p-4">
            <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Movimentações do período ({data.movements.length})</h3>
            <TableWrap>
              <table className="w-full border-collapse bg-white">
                <thead><tr><th className={thCls}>Data</th><th className={thCls}>Tipo</th><th className={thCls}>Descrição</th><th className={thCls}>Categoria</th><th className={thCls}>Conta</th><th className={thCls}>Valor</th></tr></thead>
                <tbody>
                  {data.movements.map((m) => (
                    <tr key={m.id} className="border-t border-slate-100">
                      <td className={tdCls}>{fmtDate(m.date)}</td>
                      <td className={tdCls}><Badge tone={m.type === "entrada" ? "green" : "red"}>{m.type === "entrada" ? "Entrada" : "Saída"}</Badge></td>
                      <td className={tdCls}>{m.description}</td>
                      <td className={tdCls}>{m.chartName}</td>
                      <td className={tdCls}>{m.accountName}</td>
                      <td className={`${tdCls} text-right font-bold ${m.type === "entrada" ? "text-emerald-700" : "text-red-700"}`}>{brl(m.amountNum)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </Card>

          {data.transfers.length > 0 && (
            <Card className="mt-4 p-4">
              <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Transferências entre contas (não afetam o resultado)</h3>
              <TableWrap>
                <table className="w-full border-collapse bg-white">
                  <thead><tr><th className={thCls}>Data</th><th className={thCls}>Origem</th><th className={thCls}>Destino</th><th className={thCls}>Valor</th></tr></thead>
                  <tbody>
                    {data.transfers.map((t) => (
                      <tr key={t.id} className="border-t border-slate-100">
                        <td className={tdCls}>{fmtDate(t.date)}</td>
                        <td className={tdCls}>{t.fromName}</td>
                        <td className={tdCls}>{t.toName}</td>
                        <td className={`${tdCls} text-right font-bold`}>{brl(t.amountNum)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </Card>
          )}
        </>
      )}
    </AppShell>
  );
}
