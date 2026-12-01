"use client";

import { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Btn, Card, Empty, Field, PageHeader, Stat, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { api, useCatalog } from "@/lib/client";
import { brl, fmtDate } from "@/lib/format";
import { exportExcel, exportPDF } from "@/lib/export";
import { FileCheck2, FileDown, FileSpreadsheet } from "lucide-react";

type Report = {
  abertura: number; fechamento: number; totRec: number; totDes: number; resultado: number;
  movements: { id: number; date: string; type: string; description: string; chartName: string; groupName: string; accountName: string; walletName: string; entityName: string; methodName: string; contactName: string; amountNum: number; attachmentUrl?: string | null; documentNumber?: string | null }[];
  byCategory: { name: string; receitas: number; despesas: number; resultado: number }[];
  byWallet: { name: string; receitas: number; despesas: number; resultado: number }[];
  byAccount: { name: string; receitas: number; despesas: number; resultado: number; tipo: string }[];
  transfers: { id: number; date: string; fromName: string; toName: string; amountNum: number }[];
};

const PRESETS = [
  { key: "mes", label: "Mensal" },
  { key: "tri", label: "Trimestral" },
  { key: "sem", label: "Semestral" },
  { key: "ano", label: "Anual" },
  { key: "custom", label: "Personalizado" },
];

export default function PrestacaoPage() {
  const { catalog } = useCatalog();
  const [preset, setPreset] = useState("mes");
  const [refMonth, setRefMonth] = useState(new Date().getMonth() + 1);
  const [refQuarter, setRefQuarter] = useState(Math.floor(new Date().getMonth() / 3) + 1);
  const [refHalf, setRefHalf] = useState(new Date().getMonth() < 6 ? 1 : 2);
  const [year, setYear] = useState(new Date().getFullYear());
  const [from, setFrom] = useState(`${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}-01`);
  const [to, setTo] = useState(`${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}-${new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate()}`);
  const [entityId, setEntityId] = useState("");
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);

  const range: [string, string] = (() => {
    if (preset === "custom") return [from, to];
    if (preset === "mes") {
      const last = new Date(year, refMonth, 0).getDate();
      return [`${year}-${String(refMonth).padStart(2, "0")}-01`, `${year}-${String(refMonth).padStart(2, "0")}-${last}`];
    }
    if (preset === "tri") {
      const m1 = (refQuarter - 1) * 3 + 1;
      const last = new Date(year, m1 + 2, 0).getDate();
      return [`${year}-${String(m1).padStart(2, "0")}-01`, `${year}-${String(m1 + 2).padStart(2, "0")}-${last}`];
    }
    if (preset === "sem") {
      const m1 = refHalf === 1 ? 1 : 7;
      const last = new Date(year, m1 + 5, 0).getDate();
      return [`${year}-${String(m1).padStart(2, "0")}-01`, `${year}-${String(m1 + 5).padStart(2, "0")}-${last}`];
    }
    return [`${year}-01-01`, `${year}-12-31`];
  })();

  const periodLabel = (() => {
    if (preset === "mes") return `${String(refMonth).padStart(2, "0")}/${year}`;
    if (preset === "tri") return `${refQuarter}º trimestre/${year}`;
    if (preset === "sem") return `${refHalf}º semestre/${year}`;
    if (preset === "ano") return `Exercício ${year}`;
    return `${fmtDate(from)} a ${fmtDate(to)}`;
  })();

  useEffect(() => {
    setLoading(true);
    const p = new URLSearchParams({ from: range[0], to: range[1], year: String(year) });
    if (entityId) p.set("entityId", entityId);
    api(`/api/reports?${p.toString()}`).then(setData).catch(() => {}).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, refMonth, refQuarter, refHalf, year, from, to, entityId]);

  function handleExport(kind: "pdf" | "excel") {
    if (!data) return;
    const rec = data.movements.filter((m) => m.type === "entrada");
    const des = data.movements.filter((m) => m.type === "saida");
    const head = ["Data", "Descrição", "Origem/Destino", "Conta", "Valor"];
    const recBody = rec.map((m) => [fmtDate(m.date), m.description, `${m.chartName} · ${m.walletName}`, m.accountName, brl(m.amountNum)]);
    const desBody = des.map((m) => [fmtDate(m.date), m.description, `${m.chartName} · ${m.walletName}`, m.accountName, brl(m.amountNum)]);
    if (kind === "excel") {
      exportExcel(`prestacao-${periodLabel.replace(/\W+/g, "-")}.xlsx`, [
        { name: "Resumo", rows: [{ Período: periodLabel, "Saldo inicial": data.abertura, Receitas: data.totRec, Despesas: data.totDes, "Saldo final": data.fechamento }] },
        { name: "Receitas", rows: rec.map((m) => ({ Data: m.date, Descrição: m.description, Categoria: m.chartName, Carteira: m.walletName, Conta: m.accountName, Valor: m.amountNum })) },
        { name: "Despesas", rows: des.map((m) => ({ Data: m.date, Descrição: m.description, Categoria: m.chartName, Carteira: m.walletName, Conta: m.accountName, Valor: m.amountNum })) },
        { name: "Por finalidade", rows: data.byWallet.map((w) => ({ Carteira: w.name, Receitas: w.receitas, Despesas: w.despesas, Resultado: w.resultado })) },
        { name: "Por conta", rows: data.byAccount.map((w) => ({ Conta: w.name, Receitas: w.receitas, Despesas: w.despesas, Resultado: w.resultado })) },
      ]);
    } else {
      exportPDF({
        filename: `prestacao-${periodLabel.replace(/\W+/g, "-")}.pdf`,
        title: "Prestação de Contas",
        subtitle: `Instituto Mater Eucharistica · Colégio Gratia Plena — ${periodLabel}`,
        meta: [
          `Saldo inicial: ${brl(data.abertura)}`, `Receitas: ${brl(data.totRec)}`,
          `Despesas: ${brl(data.totDes)}`, `Saldo final: ${brl(data.fechamento)}`,
        ],
        sections: [
          { title: "Receitas detalhadas", head, body: recBody, foot: [["", "", "", "Total", brl(data.totRec)]] },
          { title: "Despesas detalhadas", head, body: desBody, foot: [["", "", "", "Total", brl(data.totDes)]] },
          { title: "Destinação dos recursos (por carteira)", head: ["Carteira", "Receitas", "Despesas", "Resultado"], body: data.byWallet.map((w) => [w.name, brl(w.receitas), brl(w.despesas), brl(w.resultado)]) },
          { title: "Onde está o dinheiro (por conta)", head: ["Conta", "Receitas", "Despesas", "Resultado"], body: data.byAccount.map((w) => [w.name, brl(w.receitas), brl(w.despesas), brl(w.resultado)]) },
        ],
      });
    }
  }

  const years = Array.from({ length: 7 }, (_, i) => new Date().getFullYear() - 3 + i);
  const rec = data?.movements.filter((m) => m.type === "entrada") ?? [];
  const des = data?.movements.filter((m) => m.type === "saida") ?? [];

  return (
    <AppShell>
      <PageHeader
        title="Prestação de Contas"
        subtitle="Documento gerencial completo: receitas, despesas, origem, destinação e saldos"
        actions={
          <>
            <Btn variant="outline" onClick={() => handleExport("excel")}><FileSpreadsheet className="h-4 w-4" /> Excel</Btn>
            <Btn variant="gold" onClick={() => handleExport("pdf")}><FileCheck2 className="h-4 w-4" /> Gerar prestação (PDF)</Btn>
          </>
        }
      />

      <Card className="mb-4 p-4">
        <div className="mb-3 flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button key={p.key} onClick={() => setPreset(p.key)}
              className={`rounded-lg px-4 py-2 text-sm font-semibold ${preset === p.key ? "bg-[#1b2547] text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="Ano">
            <select className={inputCls} value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </Field>
          {preset === "mes" && (
            <Field label="Mês">
              <select className={inputCls} value={refMonth} onChange={(e) => setRefMonth(Number(e.target.value))}>
                {Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
              </select>
            </Field>
          )}
          {preset === "tri" && (
            <Field label="Trimestre">
              <select className={inputCls} value={refQuarter} onChange={(e) => setRefQuarter(Number(e.target.value))}>
                {[1, 2, 3, 4].map((q) => <option key={q} value={q}>{q}º</option>)}
              </select>
            </Field>
          )}
          {preset === "sem" && (
            <Field label="Semestre">
              <select className={inputCls} value={refHalf} onChange={(e) => setRefHalf(Number(e.target.value))}>
                <option value={1}>1º</option><option value={2}>2º</option>
              </select>
            </Field>
          )}
          {preset === "custom" && (
            <>
              <Field label="De"><input type="date" className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="Até"><input type="date" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            </>
          )}
          <Field label="Entidade">
            <select className={inputCls} value={entityId} onChange={(e) => setEntityId(e.target.value)}>
              <option value="">Todas (consolidado)</option>
              {catalog.entities.map((e) => <option key={e.id} value={e.id}>{e.shortName || e.name}</option>)}
            </select>
          </Field>
        </div>
        <p className="mt-3 text-sm text-slate-600">Período apurado: <strong>{fmtDate(range[0])} a {fmtDate(range[1])}</strong> · {periodLabel}</p>
      </Card>

      {loading || !data ? <Empty message="Gerando prestação…" /> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label="Saldo inicial" value={data.abertura} tone="navy" />
            <Stat label="Receitas" value={data.totRec} tone="green" />
            <Stat label="Despesas" value={data.totDes} tone="red" />
            <Stat label="Resultado" value={data.resultado} tone={data.resultado >= 0 ? "green" : "red"} />
            <Stat label="Saldo final" value={data.fechamento} tone="gold" />
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card className="p-4">
              <h3 className="mb-2 text-sm font-bold text-emerald-700">Receitas detalhadas ({rec.length}) · {brl(data.totRec)}</h3>
              <TableWrap>
                <table className="w-full border-collapse bg-white">
                  <thead><tr><th className={thCls}>Data</th><th className={thCls}>Descrição</th><th className={thCls}>Origem</th><th className={thCls}>Valor</th></tr></thead>
                  <tbody>
                    {rec.slice(0, 100).map((m) => (
                      <tr key={m.id} className="border-t border-slate-100">
                        <td className={tdCls}>{fmtDate(m.date)}</td>
                        <td className={tdCls}>{m.description}</td>
                        <td className={tdCls}>{m.chartName}</td>
                        <td className={`${tdCls} text-right font-bold text-emerald-700`}>{brl(m.amountNum)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
              {rec.length > 100 && <p className="mt-2 text-xs text-slate-500">Exibindo 100 de {rec.length} — exporte o PDF/Excel para ver tudo.</p>}
            </Card>
            <Card className="p-4">
              <h3 className="mb-2 text-sm font-bold text-red-700">Despesas detalhadas ({des.length}) · {brl(data.totDes)}</h3>
              <TableWrap>
                <table className="w-full border-collapse bg-white">
                  <thead><tr><th className={thCls}>Data</th><th className={thCls}>Descrição</th><th className={thCls}>Categoria</th><th className={thCls}>Valor</th></tr></thead>
                  <tbody>
                    {des.slice(0, 100).map((m) => (
                      <tr key={m.id} className="border-t border-slate-100">
                        <td className={tdCls}>{fmtDate(m.date)}</td>
                        <td className={tdCls}>{m.description}</td>
                        <td className={tdCls}>{m.chartName}</td>
                        <td className={`${tdCls} text-right font-bold text-red-700`}>{brl(m.amountNum)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
              {des.length > 100 && <p className="mt-2 text-xs text-slate-500">Exibindo 100 de {des.length} — exporte o PDF/Excel para ver tudo.</p>}
            </Card>
            <Card className="p-4">
              <h3 className="mb-2 text-sm font-bold text-[#1b2547]">Destinação dos recursos (carteiras)</h3>
              <TableWrap>
                <table className="w-full border-collapse bg-white">
                  <thead><tr><th className={thCls}>Carteira</th><th className={thCls}>Receitas</th><th className={thCls}>Despesas</th><th className={thCls}>Resultado</th></tr></thead>
                  <tbody>
                    {data.byWallet.map((w) => (
                      <tr key={w.name} className="border-t border-slate-100">
                        <td className={tdCls}>{w.name}</td>
                        <td className={`${tdCls} text-right text-emerald-700`}>{brl(w.receitas)}</td>
                        <td className={`${tdCls} text-right text-red-700`}>{brl(w.despesas)}</td>
                        <td className={`${tdCls} text-right font-bold`}>{brl(w.resultado)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </Card>
            <Card className="p-4">
              <h3 className="mb-2 text-sm font-bold text-[#1b2547]">Onde está o dinheiro (contas)</h3>
              <TableWrap>
                <table className="w-full border-collapse bg-white">
                  <thead><tr><th className={thCls}>Conta</th><th className={thCls}>Receitas</th><th className={thCls}>Despesas</th><th className={thCls}>Resultado</th></tr></thead>
                  <tbody>
                    {data.byAccount.map((w) => (
                      <tr key={w.name} className="border-t border-slate-100">
                        <td className={tdCls}>{w.name}</td>
                        <td className={`${tdCls} text-right text-emerald-700`}>{brl(w.receitas)}</td>
                        <td className={`${tdCls} text-right text-red-700`}>{brl(w.despesas)}</td>
                        <td className={`${tdCls} text-right font-bold`}>{brl(w.resultado)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </Card>
          </div>

          <Card className="mt-4 p-6 text-center">
            <FileDown className="mx-auto h-8 w-8 text-[#c9a227]" />
            <h3 className="mt-2 font-bold text-[#1b2547]">Documento oficial de prestação de contas</h3>
            <p className="mx-auto mt-1 max-w-xl text-sm text-slate-500">
              O PDF contém cabeçalho institucional, saldos, receitas e despesas detalhadas, origem e destinação dos recursos e totalizadores — pronto para apresentação e arquivo.
            </p>
            <div className="mt-3 flex justify-center gap-2">
              <Btn variant="outline" onClick={() => handleExport("excel")}><FileSpreadsheet className="h-4 w-4" /> Planilha Excel</Btn>
              <Btn variant="gold" onClick={() => handleExport("pdf")}><FileDown className="h-4 w-4" /> Baixar PDF · {periodLabel}</Btn>
            </div>
            <div className="mx-auto mt-6 grid max-w-3xl grid-cols-2 gap-8 text-sm">
              <div><div className="border-t border-slate-400 pt-1">Responsável financeira</div><Badge tone="slate">data e assinatura</Badge></div>
              <div><div className="border-t border-slate-400 pt-1">Direção / Conselho</div><Badge tone="slate">data e assinatura</Badge></div>
            </div>
          </Card>
        </>
      )}
    </AppShell>
  );
}
