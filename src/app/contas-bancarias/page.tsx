"use client";

import { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Btn, Card, Empty, Field, Modal, PageHeader, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { api, useCatalog, useUser } from "@/lib/client";
import { brl, fmtDate, todayISO } from "@/lib/format";
import { exportPDF } from "@/lib/export";
import { ArrowLeftRight, FileDown, Pencil, Plus, Trash2 } from "lucide-react";

type Acc = { id: number; name: string; bank: string | null; agency: string | null; accountNumber: string | null; type: string; initialBalance: string; active: boolean; entityId: number | null };
type Tr = { id: number; date: string; description: string | null; fromName: string; toName: string; amountNum: number };

export default function ContasBancariasPage() {
  const { catalog, reload } = useCatalog();
  const { user } = useUser();
  const canWrite = user?.role === "admin" || user?.role === "financeiro";
  const isAdmin = user?.role === "admin";

  const [balances, setBalances] = useState<Record<number, number>>({});
  const [transfers, setTransfers] = useState<Tr[]>([]);
  const [loading, setLoading] = useState(true);

  const [showAcc, setShowAcc] = useState(false);
  const [editing, setEditing] = useState<Acc | null>(null);
  const [form, setForm] = useState({ name: "", bank: "", agency: "", accountNumber: "", type: "corrente", initialBalance: "0", entityId: "", active: true });
  const [showTr, setShowTr] = useState(false);
  const [trForm, setTrForm] = useState({ date: todayISO(), fromAccountId: "", toAccountId: "", amount: "", description: "", entityId: "" });
  const [error, setError] = useState("");
  const [recon, setRecon] = useState<Record<number, string>>({});

  const load = async () => {
    setLoading(true);
    try {
      const d = await api("/api/dashboard?year=" + new Date().getFullYear());
      const map: Record<number, number> = {};
      for (const a of d.accounts) map[a.id] = a.balance;
      setBalances(map);
      const t = await api("/api/transfers");
      setTransfers(t.transfers);
    } catch {}
    finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  function openNew() {
    setEditing(null);
    setForm({ name: "", bank: "", agency: "", accountNumber: "", type: "corrente", initialBalance: "0", entityId: "", active: true });
    setError("");
    setShowAcc(true);
  }
  function openEdit(a: Acc) {
    setEditing(a);
    setForm({ name: a.name, bank: a.bank ?? "", agency: a.agency ?? "", accountNumber: a.accountNumber ?? "", type: a.type, initialBalance: String(a.initialBalance ?? 0), entityId: a.entityId ? String(a.entityId) : "", active: a.active });
    setError("");
    setShowAcc(true);
  }
  async function saveAcc() {
    setError("");
    try {
      const payload = { ...form, initialBalance: Number(form.initialBalance) || 0, entityId: form.entityId ? Number(form.entityId) : null };
      if (editing) await api(`/api/catalog?resource=finaccounts&id=${editing.id}`, { method: "PUT", body: JSON.stringify(payload) });
      else await api("/api/catalog?resource=finaccounts", { method: "POST", body: JSON.stringify(payload) });
      setShowAcc(false);
      reload();
      load();
    } catch (e: unknown) { setError(e instanceof Error ? e.message : "Erro ao salvar."); }
  }
  async function deleteAcc(a: Acc) {
    if (!confirm(`Excluir a conta "${a.name}"?`)) return;
    try {
      await api(`/api/catalog?resource=finaccounts&id=${a.id}`, { method: "DELETE" });
      reload();
      load();
    } catch (e: unknown) { alert(e instanceof Error ? e.message : "Erro."); }
  }
  async function saveTransfer() {
    setError("");
    try {
      await api("/api/transfers", {
        method: "POST",
        body: JSON.stringify({
          date: trForm.date,
          fromAccountId: Number(trForm.fromAccountId),
          toAccountId: Number(trForm.toAccountId),
          amount: Number(trForm.amount),
          description: trForm.description,
          entityId: trForm.entityId ? Number(trForm.entityId) : null,
        }),
      });
      setShowTr(false);
      setTrForm({ date: todayISO(), fromAccountId: "", toAccountId: "", amount: "", description: "", entityId: "" });
      load();
    } catch (e: unknown) { setError(e instanceof Error ? e.message : "Erro ao salvar."); }
  }
  async function deleteTransfer(id: number) {
    if (!confirm("Excluir esta transferência?")) return;
    try {
      await api(`/api/transfers?id=${id}`, { method: "DELETE" });
      load();
    } catch (e: unknown) { alert(e instanceof Error ? e.message : "Erro."); }
  }

  const typeLabel: Record<string, string> = { caixa: "Caixa físico", corrente: "Conta corrente", poupanca: "Poupança", pix: "PIX", aplicacao: "Aplicação", outro: "Outro" };
  const accounts = catalog.financialAccounts;

  return (
    <AppShell>
      <PageHeader
        title="Contas Bancárias e Financeiras"
        subtitle="Saldos por conta, transferências entre contas e conciliação com o extrato"
        actions={
          canWrite ? (
            <>
              <Btn variant="gold" onClick={() => setShowTr(true)}><ArrowLeftRight className="h-4 w-4" /> Transferir entre contas</Btn>
              <Btn onClick={openNew}><Plus className="h-4 w-4" /> Nova conta</Btn>
            </>
          ) : undefined
        }
      />

      {loading ? <Empty message="Carregando contas…" /> : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {accounts.map((a) => {
            const bal = balances[a.id] ?? Number(a.initialBalance ?? 0);
            const ext = recon[a.id] !== undefined && recon[a.id] !== "" ? Number(recon[a.id]) : null;
            const diff = ext !== null ? ext - bal : null;
            return (
              <Card key={a.id} className="p-4">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="font-bold text-slate-900">{a.name}</h3>
                    <p className="text-xs text-slate-500">{a.bank ?? ""}{a.agency ? ` · Ag. ${a.agency}` : ""}{a.accountNumber ? ` · ${a.accountNumber}` : ""}</p>
                    <div className="mt-1 flex gap-1">
                      <Badge tone={a.type === "caixa" ? "gold" : "blue"}>{typeLabel[a.type] ?? a.type}</Badge>
                      {!a.active && <Badge tone="slate">inativa</Badge>}
                    </div>
                  </div>
                  {canWrite && (
                    <div className="flex gap-1">
                      <button onClick={() => openEdit(a as Acc)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100"><Pencil className="h-4 w-4" /></button>
                      {isAdmin && <button onClick={() => deleteAcc(a as Acc)} className="rounded p-1.5 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>}
                    </div>
                  )}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                  <div className="rounded-lg bg-slate-50 p-2"><p className="text-[11px] text-slate-500">Saldo inicial</p><p className="font-bold">{brl(Number(a.initialBalance ?? 0))}</p></div>
                  <div className={`rounded-lg p-2 ${bal < 0 ? "bg-red-50" : "bg-emerald-50"}`}><p className="text-[11px] text-slate-600">Saldo atual (sistema)</p><p className={`font-bold ${bal < 0 ? "text-red-700" : "text-emerald-700"}`}>{brl(bal)}</p></div>
                </div>
                <div className="mt-2 rounded-lg bg-slate-50 p-2">
                  <p className="mb-1 text-[11px] font-semibold uppercase text-slate-500">Conciliação · saldo do extrato</p>
                  <div className="flex items-center gap-2">
                    <input type="number" step="0.01" className={inputCls} placeholder="R$ do banco" value={recon[a.id] ?? ""} onChange={(e) => setRecon({ ...recon, [a.id]: e.target.value })} />
                    {diff !== null && <Badge tone={Math.abs(diff) < 0.01 ? "green" : "red"}>{Math.abs(diff) < 0.01 ? "OK" : brl(diff)}</Badge>}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Card className="mt-4 p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#1b2547]">Transferências entre contas ({transfers.length})</h3>
          <Btn variant="outline" onClick={() => exportPDF({ filename: "transferencias.pdf", title: "Transferências entre contas", sections: [{ title: "Registros", head: ["Data", "Origem", "Destino", "Descrição", "Valor"], body: transfers.map((t) => [fmtDate(t.date), t.fromName, t.toName, t.description ?? "", brl(t.amountNum)]) }] })}><FileDown className="h-4 w-4" /> PDF</Btn>
        </div>
        <p className="mb-3 text-xs text-slate-500">Transferências movem o saldo entre contas e <strong>não</strong> são contabilizadas como receita ou despesa.</p>
        {transfers.length === 0 ? <Empty /> : (
          <TableWrap>
            <table className="w-full border-collapse bg-white">
              <thead><tr><th className={thCls}>Data</th><th className={thCls}>Origem</th><th className={thCls}>Destino</th><th className={thCls}>Descrição</th><th className={thCls}>Valor</th>{isAdmin && <th className={thCls}>Ações</th>}</tr></thead>
              <tbody>
                {transfers.map((t) => (
                  <tr key={t.id} className="border-t border-slate-100">
                    <td className={tdCls}>{fmtDate(t.date)}</td>
                    <td className={tdCls}>{t.fromName}</td>
                    <td className={tdCls}>{t.toName}</td>
                    <td className={tdCls}>{t.description ?? "—"}</td>
                    <td className={`${tdCls} text-right font-bold`}>{brl(t.amountNum)}</td>
                    {isAdmin && <td className={tdCls}><button onClick={() => deleteTransfer(t.id)} className="rounded p-1.5 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>

      {showAcc && (
        <Modal title={editing ? "Editar conta" : "Nova conta"} onClose={() => setShowAcc(false)}>
          <div className="space-y-3">
            <Field label="Nome *"><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: Conta Corrente — Banco do Brasil" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Instituição"><input className={inputCls} value={form.bank} onChange={(e) => setForm({ ...form, bank: e.target.value })} /></Field>
              <Field label="Tipo">
                <select className={inputCls} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  <option value="corrente">Conta corrente</option>
                  <option value="poupanca">Poupança</option>
                  <option value="pix">PIX</option>
                  <option value="caixa">Caixa físico</option>
                  <option value="aplicacao">Aplicação</option>
                  <option value="outro">Outro</option>
                </select>
              </Field>
              <Field label="Agência"><input className={inputCls} value={form.agency} onChange={(e) => setForm({ ...form, agency: e.target.value })} /></Field>
              <Field label="Número da conta"><input className={inputCls} value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} /></Field>
              <Field label="Saldo inicial (R$)"><input type="number" step="0.01" className={inputCls} value={form.initialBalance} onChange={(e) => setForm({ ...form, initialBalance: e.target.value })} /></Field>
              <Field label="Entidade">
                <select className={inputCls} value={form.entityId} onChange={(e) => setForm({ ...form, entityId: e.target.value })}>
                  <option value="">Todas</option>
                  {catalog.entities.map((e) => <option key={e.id} value={e.id}>{e.shortName || e.name}</option>)}
                </select>
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Ativa</label>
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setShowAcc(false)}>Cancelar</Btn>
              <Btn onClick={saveAcc}>Salvar</Btn>
            </div>
          </div>
        </Modal>
      )}

      {showTr && (
        <Modal title="Transferência entre contas" onClose={() => setShowTr(false)}>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Data"><input type="date" className={inputCls} value={trForm.date} onChange={(e) => setTrForm({ ...trForm, date: e.target.value })} /></Field>
              <Field label="Valor (R$) *"><input type="number" step="0.01" min="0" className={inputCls} value={trForm.amount} onChange={(e) => setTrForm({ ...trForm, amount: e.target.value })} /></Field>
              <Field label="Conta de origem *">
                <select className={inputCls} value={trForm.fromAccountId} onChange={(e) => setTrForm({ ...trForm, fromAccountId: e.target.value })}>
                  <option value="">Selecione…</option>
                  {catalog.financialAccounts.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.name} ({brl(balances[a.id] ?? 0)})</option>)}
                </select>
              </Field>
              <Field label="Conta de destino *">
                <select className={inputCls} value={trForm.toAccountId} onChange={(e) => setTrForm({ ...trForm, toAccountId: e.target.value })}>
                  <option value="">Selecione…</option>
                  {catalog.financialAccounts.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Descrição"><input className={inputCls} value={trForm.description} onChange={(e) => setTrForm({ ...trForm, description: e.target.value })} placeholder="Ex.: Suprimento do caixa" /></Field>
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setShowTr(false)}>Cancelar</Btn>
              <Btn onClick={saveTransfer}>Confirmar transferência</Btn>
            </div>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}
