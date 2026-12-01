"use client";

import { useEffect, useMemo, useState } from "react";
import AppShell from "@/components/AppShell";
import { Card, PageHeader, Stat, inputCls, Field, Empty } from "@/components/ui";
import { useCatalog, api } from "@/lib/client";
import { brl, monthShort } from "@/lib/format";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
} from "recharts";

const PIE_COLORS = ["#1b2547", "#c9a227", "#0ea5e9", "#10b981", "#8b5cf6", "#ef4444", "#f59e0b", "#ec4899", "#14b8a6", "#64748b"];

type DashData = {
  cards: Record<string, number>;
  monthly: { mes: number; receitas: number; despesas: number; resultado: number; saldoAcumulado: number }[];
  walletData: { id: number; name: string; color: string; saldo: number; recebido: number; utilizado: number }[];
  despesasPorCategoria: { name: string; value: number }[];
  evolucaoCaixaBanco: { mes: number; caixa: number; banco: number }[];
  accounts: { id: number; name: string; type: string; balance: number }[];
};

export default function DashboardPage() {
  const { catalog } = useCatalog();
  const [year, setYear] = useState(new Date().getFullYear());
  const [month, setMonth] = useState<number | "">("");
  const [entityId, setEntityId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [methodId, setMethodId] = useState("");
  const [data, setData] = useState<DashData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const p = new URLSearchParams({ year: String(year) });
    if (month !== "") p.set("month", String(month));
    if (entityId) p.set("entityId", entityId);
    if (accountId) p.set("accountId", accountId);
    if (methodId) p.set("methodId", methodId);
    api(`/api/dashboard?${p.toString()}`)
      .then(setData)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [year, month, entityId, accountId, methodId]);

  const monthlyChart = useMemo(
    () => (data?.monthly ?? []).map((m) => ({ name: monthShort(m.mes), Receitas: m.receitas, Despesas: m.despesas, Resultado: m.resultado })),
    [data]
  );
  const saldoChart = useMemo(
    () => (data?.monthly ?? []).map((m) => ({ name: monthShort(m.mes), Saldo: m.saldoAcumulado })),
    [data]
  );
  const caixaBancoChart = useMemo(
    () => (data?.evolucaoCaixaBanco ?? []).map((m) => ({ name: monthShort(m.mes), Caixa: m.caixa, Banco: m.banco })),
    [data]
  );
  const orcChart = useMemo(() => {
    if (!data) return [];
    return [
      { name: "Receitas", Orçado: data.cards.orcReceitas, Realizado: data.cards.realReceitas },
      { name: "Despesas", Orçado: data.cards.orcDespesas, Realizado: data.cards.realDespesas },
    ];
  }, [data]);

  const c = data?.cards;
  const years = Array.from({ length: 7 }, (_, i) => new Date().getFullYear() - 3 + i);

  return (
    <AppShell>
      <PageHeader
        title="Dashboard Financeiro"
        subtitle="Visão consolidada do Instituto Mater Eucharistica · Colégio Gratia Plena"
      />
      <Card className="mb-5 p-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Field label="Ano">
            <select className={inputCls} value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </Field>
          <Field label="Mês">
            <select className={inputCls} value={month} onChange={(e) => setMonth(e.target.value === "" ? "" : Number(e.target.value))}>
              <option value="">Ano todo</option>
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i + 1} value={i + 1}>{monthShort(i + 1)}</option>
              ))}
            </select>
          </Field>
          <Field label="Entidade">
            <select className={inputCls} value={entityId} onChange={(e) => setEntityId(e.target.value)}>
              <option value="">Todas</option>
              {catalog.entities.filter((e) => e.active).map((e) => (
                <option key={e.id} value={e.id}>{e.shortName || e.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Conta">
            <select className={inputCls} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Todas</option>
              {catalog.financialAccounts.filter((a) => a.active).map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Modalidade">
            <select className={inputCls} value={methodId} onChange={(e) => setMethodId(e.target.value)}>
              <option value="">Todas</option>
              {catalog.paymentMethods.filter((m) => m.active).map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </Field>
        </div>
      </Card>

      {loading || !c ? (
        <Empty message="Carregando indicadores…" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Saldo financeiro total" value={c.totalGeral} tone="navy" sub="Caixa + bancos + PIX" />
            <Stat label="Dinheiro físico" value={c.saldoCaixa} tone="gold" sub="Contas tipo caixa" />
            <Stat label="Contas bancárias" value={c.saldoBanco} tone="blue" sub="Corrente + poupança" />
            <Stat label="PIX" value={c.saldoPix} tone="purple" sub="Contas PIX" />
            <Stat label={`Receitas ${month !== "" ? "do mês" : "do ano"}`} value={c.receitasMes} tone="green" />
            <Stat label={`Despesas ${month !== "" ? "do mês" : "do ano"}`} value={c.despesasMes} tone="red" />
            <Stat label="Resultado" value={c.resultadoMes} tone={c.resultadoMes >= 0 ? "green" : "red"} />
            <Stat label="Recursos livres" value={c.recursosLivres} tone="blue" sub="Carteira Recursos Livres" />
            <Stat label="Reservado por finalidade" value={c.totalReservado} tone="gold" sub="Soma das carteiras vinculadas" />
            <Stat label="Contas a pagar" value={c.contasPagarTotal} tone="red" sub="Em aberto" />
            <Stat label="Contas a receber" value={c.contasReceberTotal} tone="green" sub="Em aberto" />
            <Stat label="Orçado × Realizado" value={`${c.totRealDes !== undefined ? "" : ""}${brl(c.realReceitas)} / ${brl(c.realDespesas)}`} tone="navy" sub={`Orçado: ${brl(c.orcReceitas)} / ${brl(c.orcDespesas)}`} />
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card className="p-4">
              <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Receitas × Despesas · {year}</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthlyChart}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" fontSize={11} />
                    <YAxis fontSize={11} tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v))} />
                    <Tooltip formatter={(v) => brl(Number(v))} />
                    <Legend />
                    <Bar dataKey="Receitas" fill="#10b981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Despesas" fill="#ef4444" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card className="p-4">
              <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Evolução do saldo · {year}</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={saldoChart}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" fontSize={11} />
                    <YAxis fontSize={11} tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v))} />
                    <Tooltip formatter={(v) => brl(Number(v))} />
                    <Area type="monotone" dataKey="Saldo" stroke="#1b2547" fill="#1b2547" fillOpacity={0.15} strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card className="p-4">
              <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Distribuição por finalidade (carteiras)</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={(data.walletData ?? []).filter((w) => w.saldo > 0.009)} dataKey="saldo" nameKey="name" outerRadius={90} label={false}>
                      {(data.walletData ?? []).map((w, i) => (
                        <Cell key={w.id} fill={w.color || PIE_COLORS[i % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v) => brl(Number(v))} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card className="p-4">
              <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Despesas por categoria {month !== "" ? "(mês)" : "(ano)"}</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={data.despesasPorCategoria} dataKey="value" nameKey="name" outerRadius={90}>
                      {data.despesasPorCategoria.map((_, i) => (
                        <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v) => brl(Number(v))} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card className="p-4">
              <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Dinheiro físico × bancos · {year}</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={caixaBancoChart}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" fontSize={11} />
                    <YAxis fontSize={11} tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v))} />
                    <Tooltip formatter={(v) => brl(Number(v))} />
                    <Legend />
                    <Line type="monotone" dataKey="Caixa" stroke="#c9a227" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="Banco" stroke="#0ea5e9" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card className="p-4">
              <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Orçamento × Realizado · {year}</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={orcChart} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis type="number" fontSize={11} tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v))} />
                    <YAxis type="category" dataKey="name" fontSize={12} width={70} />
                    <Tooltip formatter={(v) => brl(Number(v))} />
                    <Legend />
                    <Bar dataKey="Orçado" fill="#94a3b8" radius={[0, 4, 4, 0]} />
                    <Bar dataKey="Realizado" fill="#1b2547" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          <Card className="mt-4 p-4">
            <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Saldos por conta</h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {(data.accounts ?? []).map((a) => (
                <div key={a.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2.5">
                  <div>
                    <p className="text-sm font-semibold text-slate-800">{a.name}</p>
                    <p className="text-xs text-slate-500 capitalize">{a.type}</p>
                  </div>
                  <p className={`text-sm font-bold ${a.balance < 0 ? "text-red-600" : "text-emerald-700"}`}>{brl(a.balance)}</p>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
    </AppShell>
  );
}
