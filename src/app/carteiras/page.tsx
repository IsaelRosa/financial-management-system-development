"use client";

import { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Btn, Card, Empty, Field, Modal, PageHeader, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { api, useCatalog, useUser } from "@/lib/client";
import { brl, fmtDate, todayISO } from "@/lib/format";
import { exportExcel, exportPDF } from "@/lib/export";
import { FileDown, FileSpreadsheet, Pencil, Plus, Wallet as WalletIcon } from "lucide-react";

type W = {
  id: number; name: string; description: string | null; color: string; active: boolean;
  inicial: number; recebido: number; utilizado: number; saldo: number; initialBalance: string; entityId: number | null;
};

type Statement = {
  wallet: W;
  opening: number; totalIn: number; totalOut: number; closing: number;
  movements: { id: number; date: string; description: string; type: string; value: number; saldo: number; accountName: string | null; chartName: string | null }[];
};

export default function CarteirasPage() {
  const { catalog, reload } = useCatalog();
  const { user } = useUser();
  const canWrite = user?.role === "admin" || user?.role === "financeiro";

  const [rows, setRows] = useState<W[]>([]);
  const [loading, setLoading] = useState(true);
  const [sel, setSel] = useState<W | null>(null);
  const [stmt, setStmt] = useState<Statement | null>(null);
  const [sFrom, setSFrom] = useState(`${new Date().getFullYear()}-01-01`);
  const [sTo, setSTo] = useState(todayISO());
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<W | null>(null);
  const [form, setForm] = useState({ name: "", description: "", color: "#0ea5e9", initialBalance: "0", entityId: "", active: true });
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const d = await api("/api/wallets");
      setRows(d.wallets);
    } catch {}
    finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const openStatement = async (w: W) => {
    setSel(w);
    setStmt(null);
    const d = await api(`/api/wallets?statement=${w.id}&from=${sFrom}&to=${sTo}`);
    setStmt(d);
  };

  useEffect(() => {
    if (sel) openStatement(sel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sFrom, sTo]);

  function openNew() {
    setEditing(null);
    setForm({ name: "", description: "", color: "#0ea5e9", initialBalance: "0", entityId: "", active: true });
    setError("");
    setShowModal(true);
  }

  function openEdit(w: W) {
    setEditing(w);
    setForm({ name: w.name, description: w.description ?? "", color: w.color, initialBalance: String(w.initialBalance ?? 0), entityId: w.entityId ? String(w.entityId) : "", active: w.active });
    setError("");
    setShowModal(true);
  }

  async function save() {
    setError("");
    try {
      const payload = { ...form, initialBalance: Number(form.initialBalance) || 0, entityId: form.entityId ? Number(form.entityId) : null };
      if (editing) await api(`/api/catalog?resource=wallets&id=${editing.id}`, { method: "PUT", body: JSON.stringify(payload) });
      else await api("/api/catalog?resource=wallets", { method: "POST", body: JSON.stringify(payload) });
      setShowModal(false);
      load();
      reload();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Erro ao salvar.");
    }
  }

  function exportStmt(kind: "pdf" | "excel") {
    if (!stmt) return;
    const head = ["Data", "Descrição", "Categoria", "Conta", "Entrada", "Saída", "Saldo"];
    const body = stmt.movements.map((m) => [
      fmtDate(m.date), m.description, m.chartName ?? "—", m.accountName ?? "—",
      m.type === "entrada" ? brl(m.value) : "", m.type === "saida" ? brl(m.value) : "", brl(m.saldo),
    ]);
    if (kind === "excel") {
      exportExcel(`carteira-${stmt.wallet.name}.xlsx`, [
        { name: "Extrato", rows: stmt.movements.map((m) => ({ Data: m.date, Descrição: m.description, Tipo: m.type, Valor: m.value, Saldo: m.saldo, Conta: m.accountName ?? "", Categoria: m.chartName ?? "" })) },
      ]);
    } else {
      exportPDF({
        filename: `carteira-${stmt.wallet.name}.pdf`,
        title: `Carteira: ${stmt.wallet.name}`,
        subtitle: `Período: ${fmtDate(sFrom)} a ${fmtDate(sTo)}`,
        meta: [`Saldo inicial: ${brl(stmt.opening)}`, `Recebido: ${brl(stmt.totalIn)}`, `Utilizado: ${brl(stmt.totalOut)}`, `Saldo final: ${brl(stmt.closing)}`],
        sections: [{ title: "Extrato de movimentações", head, body }],
      });
    }
  }

  const total = rows.reduce((a, w) => a + w.saldo, 0);

  return (
    <AppShell>
      <PageHeader
        title="Carteiras Financeiras · Recursos Vinculados"
        subtitle="Destinação gerencial de cada recurso — independente de onde o dinheiro está depositado"
        actions={canWrite ? <Btn onClick={openNew}><Plus className="h-4 w-4" /> Nova carteira</Btn> : undefined}
      />

      <Card className="mb-4 border-l-4 border-l-[#c9a227] p-4">
        <p className="text-sm text-slate-600">
          Uma <strong>carteira representa a finalidade do dinheiro</strong> (manutenção, material, eventos…), não uma conta bancária.
          O saldo físico/bancário mostra <strong>onde</strong> o dinheiro está; a carteira mostra <strong>para quê</strong> ele está reservado.
          Despesas retiram valor da carteira indicada; receitas podem ser divididas entre várias carteiras no lançamento.
        </p>
      </Card>

      {loading ? <Empty message="Carregando carteiras…" /> : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((w) => (
            <Card key={w.id} className="overflow-hidden">
              <div className="h-1.5" style={{ background: w.color }} />
              <div className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <WalletIcon className="h-5 w-5" style={{ color: w.color }} />
                    <h3 className="font-bold text-slate-900">{w.name}</h3>
                  </div>
                  {canWrite && <button onClick={() => openEdit(w)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100"><Pencil className="h-4 w-4" /></button>}
                </div>
                {w.description && <p className="mt-1 text-xs text-slate-500">{w.description}</p>}
                {!w.active && <div className="mt-1"><Badge tone="slate">inativa</Badge></div>}
                <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                  <div className="rounded-lg bg-slate-50 p-2"><p className="text-[11px] text-slate-500">Inicial</p><p className="font-bold">{brl(w.inicial)}</p></div>
                  <div className="rounded-lg bg-emerald-50 p-2"><p className="text-[11px] text-emerald-700">Recebido</p><p className="font-bold text-emerald-700">{brl(w.recebido)}</p></div>
                  <div className="rounded-lg bg-red-50 p-2"><p className="text-[11px] text-red-700">Utilizado</p><p className="font-bold text-red-700">{brl(w.utilizado)}</p></div>
                  <div className="rounded-lg p-2" style={{ background: `${w.color}18` }}><p className="text-[11px] text-slate-600">Disponível</p><p className="font-bold">{brl(w.saldo)}</p></div>
                </div>
                <Btn variant="outline" className="mt-3 w-full" onClick={() => openStatement(w)}>Ver extrato e relatório</Btn>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Card className="mt-4 p-4">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-slate-600">Total em todas as carteiras (deve conferir com o saldo financeiro total)</p>
          <p className="text-xl font-bold text-[#1b2547]">{brl(total)}</p>
        </div>
      </Card>

      {sel && (
        <Modal title={`Extrato · ${sel.name}`} onClose={() => { setSel(null); setStmt(null); }} wide>
          <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="De"><input type="date" className={inputCls} value={sFrom} onChange={(e) => setSFrom(e.target.value)} /></Field>
            <Field label="Até"><input type="date" className={inputCls} value={sTo} onChange={(e) => setSTo(e.target.value)} /></Field>
            <div className="flex items-end gap-2">
              <Btn variant="outline" onClick={() => exportStmt("excel")}><FileSpreadsheet className="h-4 w-4" /></Btn>
              <Btn variant="outline" onClick={() => exportStmt("pdf")}><FileDown className="h-4 w-4" /></Btn>
            </div>
          </div>
          {!stmt ? <Empty message="Carregando extrato…" /> : (
            <>
              <div className="mb-3 flex flex-wrap gap-2">
                <Badge tone="slate">Inicial: {brl(stmt.opening)}</Badge>
                <Badge tone="green">Recebido: {brl(stmt.totalIn)}</Badge>
                <Badge tone="red">Utilizado: {brl(stmt.totalOut)}</Badge>
                <Badge tone="gold">Final: {brl(stmt.closing)}</Badge>
              </div>
              <TableWrap>
                <table className="w-full border-collapse bg-white">
                  <thead><tr><th className={thCls}>Data</th><th className={thCls}>Descrição</th><th className={thCls}>Entrada</th><th className={thCls}>Saída</th><th className={thCls}>Saldo</th></tr></thead>
                  <tbody>
                    {stmt.movements.map((m) => (
                      <tr key={m.id} className="border-t border-slate-100">
                        <td className={tdCls}>{fmtDate(m.date)}</td>
                        <td className={tdCls}>{m.description}</td>
                        <td className={`${tdCls} text-right text-emerald-700`}>{m.type === "entrada" ? brl(m.value) : ""}</td>
                        <td className={`${tdCls} text-right text-red-700`}>{m.type === "saida" ? brl(m.value) : ""}</td>
                        <td className={`${tdCls} text-right font-bold`}>{brl(m.saldo)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </>
          )}
        </Modal>
      )}

      {showModal && (
        <Modal title={editing ? "Editar carteira" : "Nova carteira"} onClose={() => setShowModal(false)}>
          <div className="space-y-3">
            <Field label="Nome *"><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: Manutenção do Colégio" /></Field>
            <Field label="Finalidade / descrição"><textarea className={inputCls} rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Cor"><input type="color" className="h-10 w-full rounded-lg border border-slate-300" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} /></Field>
              <Field label="Saldo inicial (R$)"><input type="number" step="0.01" className={inputCls} value={form.initialBalance} onChange={(e) => setForm({ ...form, initialBalance: e.target.value })} /></Field>
            </div>
            <Field label="Entidade">
              <select className={inputCls} value={form.entityId} onChange={(e) => setForm({ ...form, entityId: e.target.value })}>
                <option value="">Todas</option>
                {catalog.entities.map((e) => <option key={e.id} value={e.id}>{e.shortName || e.name}</option>)}
              </select>
            </Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Ativa</label>
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setShowModal(false)}>Cancelar</Btn>
              <Btn onClick={save}>Salvar</Btn>
            </div>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}
