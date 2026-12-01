"use client";

import { useEffect, useMemo, useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Btn, Card, Empty, Field, Modal, PageHeader, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { api, useCatalog, useUser } from "@/lib/client";
import { brl, fmtDate, todayISO } from "@/lib/format";
import { exportExcel, exportPDF } from "@/lib/export";
import { FileDown, FileSpreadsheet, Pencil, Plus, CheckCircle2, Ban, Trash2 } from "lucide-react";

type Item = {
  id: number; description: string; dueDate: string; paymentDate?: string | null; receiptDate?: string | null;
  amountNum: number; paidNum: number; openNum: number; status: string;
  contactName: string | null; chartName: string | null; walletName: string | null; accountName: string | null;
  contactId: number | null; entityId: number | null; chartAccountId: number | null; walletId: number | null;
  financialAccountId: number | null; paymentMethodId?: number | null; notes: string | null;
  installmentsTotal: number; installmentNumber: number;
};

export default function TitlesPage({ kind }: { kind: "pagar" | "receber" }) {
  const isPagar = kind === "pagar";
  const { catalog } = useCatalog();
  const { user } = useUser();
  const canWrite = user?.role === "admin" || user?.role === "financeiro";
  const isAdmin = user?.role === "admin";

  const [rows, setRows] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [fStatus, setFStatus] = useState("");
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Item | null>(null);
  const [form, setForm] = useState({ description: "", contactId: "", entityId: "", chartAccountId: "", walletId: "", financialAccountId: "", paymentMethodId: "", amount: "", dueDate: todayISO(), installments: "1", notes: "" });
  const [settle, setSettle] = useState<Item | null>(null);
  const [settleForm, setSettleForm] = useState({ value: "", date: todayISO(), financialAccountId: "", paymentMethodId: "", documentNumber: "" });
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ kind });
      if (fStatus) p.set("status", fStatus);
      const d = await api(`/api/titles?${p.toString()}`);
      setRows(d.items);
    } catch {}
    finally { setLoading(false); }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [fStatus]);

  const totals = useMemo(() => {
    const open = rows.filter((r) => !["pago", "recebido", "cancelado"].includes(r.status));
    return {
      total: rows.reduce((a, r) => a + r.amountNum, 0),
      open: open.reduce((a, r) => a + r.openNum, 0),
      overdue: open.filter((r) => r.status === "atrasado").reduce((a, r) => a + r.openNum, 0),
    };
  }, [rows]);

  function openNew() {
    setEditing(null);
    setForm({ description: "", contactId: "", entityId: "", chartAccountId: "", walletId: "", financialAccountId: "", paymentMethodId: "", amount: "", dueDate: todayISO(), installments: "1", notes: "" });
    setError("");
    setShowModal(true);
  }
  function openEdit(r: Item) {
    setEditing(r);
    setForm({
      description: r.description, contactId: r.contactId ? String(r.contactId) : "", entityId: r.entityId ? String(r.entityId) : "",
      chartAccountId: r.chartAccountId ? String(r.chartAccountId) : "", walletId: r.walletId ? String(r.walletId) : "",
      financialAccountId: r.financialAccountId ? String(r.financialAccountId) : "", paymentMethodId: r.paymentMethodId ? String(r.paymentMethodId) : "",
      amount: String(r.amountNum), dueDate: r.dueDate, installments: "1", notes: r.notes ?? "",
    });
    setError("");
    setShowModal(true);
  }
  function openSettle(r: Item) {
    setSettle(r);
    setSettleForm({ value: String(r.openNum.toFixed(2)), date: todayISO(), financialAccountId: r.financialAccountId ? String(r.financialAccountId) : "", paymentMethodId: r.paymentMethodId ? String(r.paymentMethodId) : "", documentNumber: "" });
    setError("");
  }

  async function save() {
    setError("");
    try {
      const payload = {
        description: form.description,
        contactId: form.contactId ? Number(form.contactId) : null,
        entityId: form.entityId ? Number(form.entityId) : null,
        chartAccountId: form.chartAccountId ? Number(form.chartAccountId) : null,
        walletId: form.walletId ? Number(form.walletId) : null,
        financialAccountId: form.financialAccountId ? Number(form.financialAccountId) : null,
        paymentMethodId: form.paymentMethodId ? Number(form.paymentMethodId) : null,
        amount: Number(form.amount),
        dueDate: form.dueDate,
        installments: editing ? 1 : Math.max(1, Number(form.installments) || 1),
        notes: form.notes,
      };
      if (editing) await api(`/api/titles?kind=${kind}&id=${editing.id}`, { method: "PUT", body: JSON.stringify(payload) });
      else await api(`/api/titles?kind=${kind}`, { method: "POST", body: JSON.stringify(payload) });
      setShowModal(false);
      load();
    } catch (e: unknown) { setError(e instanceof Error ? e.message : "Erro ao salvar."); }
  }

  async function confirmSettle() {
    if (!settle) return;
    setError("");
    try {
      await api(`/api/titles?kind=${kind}&id=${settle.id}&action=settle`, {
        method: "PUT",
        body: JSON.stringify({
          value: Number(settleForm.value),
          date: settleForm.date,
          financialAccountId: Number(settleForm.financialAccountId),
          paymentMethodId: settleForm.paymentMethodId ? Number(settleForm.paymentMethodId) : null,
          documentNumber: settleForm.documentNumber,
        }),
      });
      setSettle(null);
      load();
    } catch (e: unknown) { setError(e instanceof Error ? e.message : "Erro ao dar baixa."); }
  }

  async function cancelItem(r: Item) {
    if (!confirm(`Cancelar "${r.description}"?`)) return;
    try {
      await api(`/api/titles?kind=${kind}&id=${r.id}&action=cancel`, { method: "PUT", body: "{}" });
      load();
    } catch (e: unknown) { alert(e instanceof Error ? e.message : "Erro."); }
  }

  async function deleteItem(r: Item) {
    if (!confirm(`EXCLUIR "${r.description}"?`)) return;
    try {
      await api(`/api/titles?kind=${kind}&id=${r.id}`, { method: "DELETE" });
      load();
    } catch (e: unknown) { alert(e instanceof Error ? e.message : "Erro."); }
  }

  function handleExport(xkind: "pdf" | "excel") {
    const head = ["Vencimento", "Descrição", "Favorecido", "Categoria", "Valor", "Pago/Receb.", "Em aberto", "Status"];
    const body = rows.map((r) => [fmtDate(r.dueDate), r.description + (r.installmentsTotal > 1 ? ` (${r.installmentNumber}/${r.installmentsTotal})` : ""), r.contactName ?? "—", r.chartName ?? "—", brl(r.amountNum), brl(r.paidNum), brl(r.openNum), r.status]);
    if (xkind === "excel") {
      exportExcel(`${kind}.xlsx`, [{ name: isPagar ? "Contas a pagar" : "Contas a receber", rows: rows.map((r) => ({ Vencimento: r.dueDate, Descrição: r.description, Contato: r.contactName ?? "", Categoria: r.chartName ?? "", Valor: r.amountNum, Baixado: r.paidNum, Aberto: r.openNum, Status: r.status })) }]);
    } else {
      exportPDF({
        filename: `${kind}.pdf`,
        title: isPagar ? "Contas a Pagar" : "Contas a Receber",
        meta: [`Total: ${brl(totals.total)}`, `Em aberto: ${brl(totals.open)}`, `Em atraso: ${brl(totals.overdue)}`],
        sections: [{ title: "Títulos", head, body }],
      });
    }
  }

  const statusTone = (s: string) => s === "pago" || s === "recebido" ? "green" : s === "atrasado" ? "red" : s === "parcial" ? "gold" : s === "cancelado" ? "slate" : "blue";
  const chartOpts = catalog.chartAccounts.filter((c) => c.active && (isPagar ? c.type === "despesa" : c.type === "receita"));

  return (
    <AppShell>
      <PageHeader
        title={isPagar ? "Contas a Pagar" : "Contas a Receber"}
        subtitle={isPagar ? "Compromissos, vencimentos e baixas com geração automática do lançamento" : "Valores previstos, vencimentos e recebimentos com baixa automática"}
        actions={
          <>
            <Btn variant="outline" onClick={() => handleExport("excel")}><FileSpreadsheet className="h-4 w-4" /> Excel</Btn>
            <Btn variant="outline" onClick={() => handleExport("pdf")}><FileDown className="h-4 w-4" /> PDF</Btn>
            {canWrite && <Btn onClick={openNew}><Plus className="h-4 w-4" /> Novo título</Btn>}
          </>
        }
      />

      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Field label="Status">
            <select className={inputCls} value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
              <option value="">Todos</option>
              <option value="pendente">Pendente</option>
              <option value="parcial">Parcial</option>
              <option value="atrasado">Atrasado</option>
              <option value={isPagar ? "pago" : "recebido"}>{isPagar ? "Pago" : "Recebido"}</option>
              <option value="cancelado">Cancelado</option>
            </select>
          </Field>
          <div className="flex flex-wrap gap-2 pt-5">
            <Badge tone="slate">Total: {brl(totals.total)}</Badge>
            <Badge tone="blue">Em aberto: {brl(totals.open)}</Badge>
            <Badge tone="red">Em atraso: {brl(totals.overdue)}</Badge>
          </div>
        </div>
      </Card>

      {loading ? <Empty message="Carregando…" /> : rows.length === 0 ? <Empty /> : (
        <TableWrap>
          <table className="w-full border-collapse bg-white">
            <thead><tr>
              <th className={thCls}>Vencimento</th><th className={thCls}>Descrição</th><th className={thCls}>{isPagar ? "Fornecedor" : "Responsável"}</th>
              <th className={thCls}>Categoria</th><th className={thCls}>Valor</th><th className={thCls}>Baixado</th>
              <th className={thCls}>Em aberto</th><th className={thCls}>Status</th>{canWrite && <th className={thCls}>Ações</th>}
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className={tdCls}>{fmtDate(r.dueDate)}</td>
                  <td className={`${tdCls} max-w-[260px] truncate`} title={r.description}>
                    {r.description}{r.installmentsTotal > 1 && <span className="text-slate-400"> ({r.installmentNumber}/{r.installmentsTotal})</span>}
                  </td>
                  <td className={tdCls}>{r.contactName ?? "—"}</td>
                  <td className={tdCls}>{r.chartName ?? "—"}</td>
                  <td className={`${tdCls} text-right font-bold`}>{brl(r.amountNum)}</td>
                  <td className={`${tdCls} text-right text-slate-500`}>{brl(r.paidNum)}</td>
                  <td className={`${tdCls} text-right font-bold ${r.openNum > 0 ? (r.status === "atrasado" ? "text-red-700" : "text-amber-700") : "text-emerald-700"}`}>{brl(r.openNum)}</td>
                  <td className={tdCls}><Badge tone={statusTone(r.status)}>{r.status}</Badge></td>
                  {canWrite && (
                    <td className={tdCls}>
                      <div className="flex gap-1">
                        {r.openNum > 0.009 && !["cancelado"].includes(r.status) && (
                          <button onClick={() => openSettle(r)} className="rounded bg-emerald-100 p-1.5 text-emerald-700 hover:bg-emerald-200" title={isPagar ? "Dar baixa (pagar)" : "Dar baixa (receber)"}><CheckCircle2 className="h-4 w-4" /></button>
                        )}
                        <button onClick={() => openEdit(r)} className="rounded p-1.5 text-slate-600 hover:bg-slate-200" title="Editar"><Pencil className="h-4 w-4" /></button>
                        {!["pago", "recebido", "cancelado"].includes(r.status) && (
                          <button onClick={() => cancelItem(r)} className="rounded p-1.5 text-amber-600 hover:bg-amber-100" title="Cancelar"><Ban className="h-4 w-4" /></button>
                        )}
                        {isAdmin && <button onClick={() => deleteItem(r)} className="rounded p-1.5 text-red-600 hover:bg-red-100" title="Excluir"><Trash2 className="h-4 w-4" /></button>}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}

      {showModal && (
        <Modal title={editing ? "Editar título" : `Novo título ${isPagar ? "a pagar" : "a receber"}`} onClose={() => setShowModal(false)} wide>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Descrição *" className="sm:col-span-2 lg:col-span-3"><input className={inputCls} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
            <Field label={isPagar ? "Fornecedor" : "Responsável pelo pagamento"}>
              <select className={inputCls} value={form.contactId} onChange={(e) => setForm({ ...form, contactId: e.target.value })}>
                <option value="">—</option>
                {catalog.contacts.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Entidade">
              <select className={inputCls} value={form.entityId} onChange={(e) => setForm({ ...form, entityId: e.target.value })}>
                <option value="">—</option>
                {catalog.entities.map((e) => <option key={e.id} value={e.id}>{e.shortName || e.name}</option>)}
              </select>
            </Field>
            <Field label="Categoria">
              <select className={inputCls} value={form.chartAccountId} onChange={(e) => setForm({ ...form, chartAccountId: e.target.value })}>
                <option value="">—</option>
                {chartOpts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Carteira">
              <select className={inputCls} value={form.walletId} onChange={(e) => setForm({ ...form, walletId: e.target.value })}>
                <option value="">Recursos Livres</option>
                {catalog.wallets.filter((w) => w.active).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </Field>
            <Field label="Valor total (R$) *"><input type="number" step="0.01" min="0" className={inputCls} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field>
            <Field label="Vencimento (1ª parcela) *"><input type="date" className={inputCls} value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></Field>
            {!editing && <Field label="Parcelas"><input type="number" min="1" max="60" className={inputCls} value={form.installments} onChange={(e) => setForm({ ...form, installments: e.target.value })} /></Field>}
            <Field label="Conta prevista">
              <select className={inputCls} value={form.financialAccountId} onChange={(e) => setForm({ ...form, financialAccountId: e.target.value })}>
                <option value="">—</option>
                {catalog.financialAccounts.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
            {!isPagar && (
              <Field label="Forma de recebimento">
                <select className={inputCls} value={form.paymentMethodId} onChange={(e) => setForm({ ...form, paymentMethodId: e.target.value })}>
                  <option value="">—</option>
                  {catalog.paymentMethods.filter((m) => m.active).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </Field>
            )}
            <Field label="Observações" className="sm:col-span-2 lg:col-span-3"><textarea className={inputCls} rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          </div>
          {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <Btn variant="ghost" onClick={() => setShowModal(false)}>Cancelar</Btn>
            <Btn onClick={save}>Salvar</Btn>
          </div>
        </Modal>
      )}

      {settle && (
        <Modal title={`${isPagar ? "Baixa de pagamento" : "Baixa de recebimento"} · ${settle.description}`} onClose={() => setSettle(null)}>
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Badge tone="slate">Total: {brl(settle.amountNum)}</Badge>
              <Badge tone="blue">Já baixado: {brl(settle.paidNum)}</Badge>
              <Badge tone="gold">Em aberto: {brl(settle.openNum)}</Badge>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={`Valor ${isPagar ? "pago" : "recebido"} (R$)`}><input type="number" step="0.01" min="0" className={inputCls} value={settleForm.value} onChange={(e) => setSettleForm({ ...settleForm, value: e.target.value })} /></Field>
              <Field label={`Data ${isPagar ? "do pagamento" : "do recebimento"}`}><input type="date" className={inputCls} value={settleForm.date} onChange={(e) => setSettleForm({ ...settleForm, date: e.target.value })} /></Field>
              <Field label="Conta utilizada *">
                <select className={inputCls} value={settleForm.financialAccountId} onChange={(e) => setSettleForm({ ...settleForm, financialAccountId: e.target.value })}>
                  <option value="">Selecione…</option>
                  {catalog.financialAccounts.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </Field>
              <Field label="Forma">
                <select className={inputCls} value={settleForm.paymentMethodId} onChange={(e) => setSettleForm({ ...settleForm, paymentMethodId: e.target.value })}>
                  <option value="">—</option>
                  {catalog.paymentMethods.filter((m) => m.active).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Documento / comprovante"><input className={inputCls} value={settleForm.documentNumber} onChange={(e) => setSettleForm({ ...settleForm, documentNumber: e.target.value })} /></Field>
            <p className="text-xs text-slate-500">A baixa gera automaticamente o lançamento financeiro correspondente (entrada/saída).</p>
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setSettle(null)}>Cancelar</Btn>
              <Btn variant="success" onClick={confirmSettle}>Confirmar baixa</Btn>
            </div>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}
