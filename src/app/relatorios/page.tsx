"use client";

import { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { Btn, Card, Empty, Field, PageHeader, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { api, useCatalog } from "@/lib/client";
import { brl, fmtDate } from "@/lib/format";
import { exportExcel, exportPDF } from "@/lib/export";
import { FileDown, FileSpreadsheet } from "lucide-react";

const REPORTS = [
  { key: "fluxo", label: "Fluxo de caixa do período", desc: "Todas as movimentações com saldo inicial e final" },
  { key: "dre", label: "Demonstrativo de receitas e despesas", desc: "Totalizadores por categoria" },
  { key: "carteira", label: "Relatório por carteira / finalidade", desc: "Origem e destinação gerencial" },
  { key: "conta", label: "Relatório por conta (físico × banco)", desc: "Onde o dinheiro está" },
  { key: "doacoes", label: "Relatório de doações", desc: "Filtra categorias de doação" },
  { key: "eventos", label: "Relatório de eventos e vendas", desc: "Bazar, pizzas, rifas e eventos" },
  { key: "categoria", label: "Despesas por categoria", desc: "Ranking de gastos" },
];

type Report = {
  abertura: number; fechamento: number; totRec: number; totDes: number; resultado: number;
  movements: { id: number; date: string; type: string; description: string; chartName: string; groupName: string; accountName: string; walletName: string; entityName: string; methodName: string; contactName: string; amountNum: number }[];
  byCategory: { name: string; receitas: number; despesas: number; resultado: number }[];
  byWallet: { name: string; receitas: number; despesas: number; resultado: number }[];
  byAccount: { name: string; receitas: number; despesas: number; resultado: number; tipo: string }[];
};

export default function RelatoriosPage() {
  const { catalog } = useCatalog();
  const [report, setReport] = useState("fluxo");
  const [from, setFrom] = useState(`${new Date().getFullYear()}-01-01`);
  const [to, setTo] = useState(`${new Date().getFullYear()}-12-31`);
  const [entityId, setEntityId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [walletId, setWalletId] = useState("");
  const [chartId, setChartId] = useState("");
  const [methodId, setMethodId] = useState("");
  const [origin, setOrigin] = useState("");
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ from, to, year: from.slice(0, 4) });
      if (entityId) p.set("entityId", entityId);
      if (accountId) p.set("accountId", accountId);
      if (walletId) p.set("walletId", walletId);
      if (chartId) p.set("chartId", chartId);
      if (methodId) p.set("methodId", methodId);
      if (origin) p.set("origin", origin);
      const d = await api(`/api/reports?${p.toString()}`);
      setData(d);
    } catch {}
    finally { setLoading(false); }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  const active = REPORTS.find((r) => r.key === report)!;

  function filteredMovements() {
    let mov = data?.movements ?? [];
    if (report === "doacoes") mov = mov.filter((m) => /doaç|doac|padrinho|contribui/i.test(m.chartName + " " + m.groupName + " " + m.description));
    if (report === "eventos") mov = mov.filter((m) => /bazar|pizza|rifa|evento|venda|festa/i.test(m.chartName + " " + m.groupName + " " + m.description + " " + m.walletName));
    return mov;
  }

  const mov = filteredMovements();
  const movRec = mov.filter((m) => m.type === "entrada").reduce((a, m) => a + m.amountNum, 0);
  const movDes = mov.filter((m) => m.type === "saida").reduce((a, m) => a + m.amountNum, 0);

  function handleExport(kind: "pdf" | "excel") {
    if (!data) return;
    const head = ["Data", "Tipo", "Descrição", "Categoria", "Carteira", "Conta", "Valor"];
    const body = mov.map((m) => [fmtDate(m.date), m.type === "entrada" ? "Entrada" : "Saída", m.description, m.chartName, m.walletName, m.accountName, brl(m.amountNum)]);
    const title = `${active.label} · ${fmtDate(from)} a ${fmtDate(to)}`;
    if (kind === "excel") {
      exportExcel(`${report}.xlsx`, [
        { name: "Dados", rows: mov.map((m) => ({ Data: m.date, Tipo: m.type, Descrição: m.description, Categoria: m.chartName, Carteira: m.walletName, Conta: m.accountName, Valor: m.amountNum })) },
        { name: "Por categoria", rows: data.byCategory.map((c) => ({ Categoria: c.name, Receitas: c.receitas, Despesas: c.despesas, Resultado: c.resultado })) },
        { name: "Por carteira", rows: data.byWallet.map((c) => ({ Carteira: c.name, Receitas: c.receitas, Despesas: c.despesas, Resultado: c.resultado })) },
      ]);
    } else {
      const sections = [{ title: "Movimentações", head, body, foot: [["", "", "", "", "", "Resultado", brl(movRec - movDes)]] }];
      if (report === "dre" || report === "categoria") {
        sections.push({ title: "Por categoria", head: ["Categoria", "Receitas", "Despesas", "Resultado"], body: data.byCategory.map((c) => [c.name, brl(c.receitas), brl(c.despesas), brl(c.resultado)]), foot: [] as string[][] });
      }
      if (report === "carteira") {
        sections.push({ title: "Por carteira", head: ["Carteira", "Receitas", "Despesas", "Resultado"], body: data.byWallet.map((c) => [c.name, brl(c.receitas), brl(c.despesas), brl(c.resultado)]), foot: [] as string[][] });
      }
      if (report === "conta") {
        sections.push({ title: "Por conta", head: ["Conta", "Receitas", "Despesas", "Resultado"], body: data.byAccount.map((c) => [c.name, brl(c.receitas), brl(c.despesas), brl(c.resultado)]), foot: [] as string[][] });
      }
      exportPDF({
        filename: `${report}.pdf`,
        title: active.label,
        subtitle: `Período: ${fmtDate(from)} a ${fmtDate(to)}`,
        meta: [`Saldo inicial: ${brl(data.abertura)}`, `Receitas: ${brl(movRec)}`, `Despesas: ${brl(movDes)}`, `Saldo final: ${brl(data.abertura + movRec - movDes)}`],
        sections,
      });
    }
  }

  return (
    <AppShell>
      <PageHeader
        title="Relatórios Gerenciais"
        subtitle="Todos os relatórios usam os mesmos dados do fluxo financeiro"
        actions={
          <>
            <Btn variant="outline" onClick={() => handleExport("excel")}><FileSpreadsheet className="h-4 w-4" /> Excel</Btn>
            <Btn variant="outline" onClick={() => handleExport("pdf")}><FileDown className="h-4 w-4" /> PDF</Btn>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_1fr]">
        <Card className="h-fit p-3">
          <p className="px-2 pb-2 text-xs font-bold uppercase text-slate-500">Escolha o relatório</p>
          <div className="space-y-1">
            {REPORTS.map((r) => (
              <button key={r.key} onClick={() => setReport(r.key)}
                className={`w-full rounded-lg px-3 py-2.5 text-left ${report === r.key ? "bg-[#1b2547] text-white" : "hover:bg-slate-100"}`}>
                <p className="text-sm font-semibold">{r.label}</p>
                <p className={`text-xs ${report === r.key ? "text-slate-300" : "text-slate-500"}`}>{r.desc}</p>
              </button>
            ))}
          </div>
        </Card>

        <div>
          <Card className="mb-4 p-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Field label="De"><input type="date" className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="Até"><input type="date" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
              <Field label="Entidade">
                <select className={inputCls} value={entityId} onChange={(e) => setEntityId(e.target.value)}>
                  <option value="">Todas</option>
                  {catalog.entities.map((e) => <option key={e.id} value={e.id}>{e.shortName || e.name}</option>)}
                </select>
              </Field>
              <Field label="Conta">
                <select className={inputCls} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                  <option value="">Todas</option>
                  {catalog.financialAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </Field>
              <Field label="Carteira">
                <select className={inputCls} value={walletId} onChange={(e) => setWalletId(e.target.value)}>
                  <option value="">Todas</option>
                  {catalog.wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </Field>
              <Field label="Categoria">
                <select className={inputCls} value={chartId} onChange={(e) => setChartId(e.target.value)}>
                  <option value="">Todas</option>
                  {catalog.chartAccounts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
              <Field label="Forma pgto">
                <select className={inputCls} value={methodId} onChange={(e) => setMethodId(e.target.value)}>
                  <option value="">Todas</option>
                  {catalog.paymentMethods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </Field>
              <Field label="Origem">
                <select className={inputCls} value={origin} onChange={(e) => setOrigin(e.target.value)}>
                  <option value="">Todas</option>
                  <option value="manual">Lançamento manual</option>
                  <option value="caixa_diario">Caixa Diário</option>
                  <option value="importacao_extrato">Importação de extrato bancário</option>
                </select>
              </Field>
              <div className="flex items-end"><Btn onClick={load} className="w-full">Gerar</Btn></div>
            </div>
          </Card>

          {loading || !data ? <Empty message="Gerando relatório…" /> : (
            <Card className="p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#1b2547]">{active.label} · {mov.length} registros</h3>
                <p className="text-sm font-semibold">Receitas {brl(movRec)} · Despesas {brl(movDes)} · Resultado {brl(movRec - movDes)}</p>
              </div>
              <TableWrap>
                <table className="w-full border-collapse bg-white">
                  <thead><tr>
                    <th className={thCls}>Data</th><th className={thCls}>Tipo</th><th className={thCls}>Descrição</th>
                    <th className={thCls}>Categoria</th><th className={thCls}>Carteira</th><th className={thCls}>Conta</th><th className={thCls}>Valor</th>
                  </tr></thead>
                  <tbody>
                    {mov.slice(0, 300).map((m) => (
                      <tr key={m.id} className="border-t border-slate-100">
                        <td className={tdCls}>{fmtDate(m.date)}</td>
                        <td className={tdCls}>{m.type === "entrada" ? "Entrada" : "Saída"}</td>
                        <td className={tdCls}>{m.description}</td>
                        <td className={tdCls}>{m.chartName}</td>
                        <td className={tdCls}>{m.walletName}</td>
                        <td className={tdCls}>{m.accountName}</td>
                        <td className={`${tdCls} text-right font-bold ${m.type === "entrada" ? "text-emerald-700" : "text-red-700"}`}>{brl(m.amountNum)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
              {mov.length > 300 && <p className="mt-2 text-xs text-slate-500">Exibindo 300 de {mov.length} — exporte para ver tudo.</p>}
            </Card>
          )}
        </div>
      </div>
    </AppShell>
  );
}
