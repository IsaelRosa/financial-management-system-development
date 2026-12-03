"use client";

import { useEffect, useMemo, useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Btn, Card, Empty, Field, Modal, PageHeader, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { api, useCatalog, useUser } from "@/lib/client";
import { brl, fmtDate, todayISO } from "@/lib/format";
import { exportExcel, exportPDF } from "@/lib/export";
import { FileDown, FileSpreadsheet, Pencil, Plus, Ban, RotateCcw, Trash2, Paperclip, Search } from "lucide-react";

type Tx = {
  id: number; date: string; type: string; description: string; amountNum: number;
  status: string; chartName: string | null; groupName: string | null; entityName: string | null;
  accountName: string | null; walletName: string | null; walletColor: string | null;
  methodName: string | null; contactName: string | null; documentNumber: string | null;
  attachmentUrl: string | null; notes: string | null; runningBalance: number;
  chartAccountId: number | null; groupId: number | null; entityId: number | null;
  financialAccountId: number; paymentMethodId: number | null; walletId: number | null; contactId: number | null;
  splits: { walletId: number; amountNum: number; walletName: string | null }[];
  origin?: string;
};

const ORIGIN_BADGE: Record<string, { label: string; tone: string }> = {
  caixa_diario: { label: "Caixa Diário", tone: "purple" },
  importacao_extrato: { label: "Importação de extrato bancário", tone: "blue" },
};

const emptyForm = {
  date: todayISO(), type: "entrada", entityId: "", groupId: "", chartAccountId: "",
  description: "", amount: "", paymentMethodId: "", financialAccountId: "",
  walletId: "", contactId: "", documentNumber: "", attachmentUrl: "", notes: "",
  splits: [] as { walletId: string; amount: string }[],
};

export default function LancamentosPage() {
  const { catalog, reload } = useCatalog();
  const { user } = useUser();
  const canWrite = user?.role === "admin" || user?.role === "financeiro";
  const isAdmin = user?.role === "admin";

  const [rows, setRows] = useState<Tx[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Tx | null>(null);
  const [form, setForm] = useState({ ...emptyForm });
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  // filters
  const [fFrom, setFFrom] = useState(`${new Date().getFullYear()}-01-01`);
  const [fTo, setFTo] = useState(`${new Date().getFullYear()}-12-31`);
  const [fType, setFType] = useState("");
  const [fEntity, setFEntity] = useState("");
  const [fAccount, setFAccount] = useState("");
  const [fWallet, setFWallet] = useState("");
  const [fStatus, setFStatus] = useState("ativo");
  const [fQ, setFQ] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ status: fStatus, limit: "1000" });
      if (fFrom) p.set("from", fFrom);
      if (fTo) p.set("to", fTo);
      if (fType) p.set("type", fType);
      if (fEntity) p.set("entityId", fEntity);
      if (fAccount) p.set("accountId", fAccount);
      if (fWallet) p.set("walletId", fWallet);
      if (fQ) p.set("q", fQ);
      const d = await api(`/api/transactions?${p.toString()}`);
      setRows(d.transactions);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Erro ao carregar.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fStatus]);

  const totals = useMemo(() => {
    const rec = rows.filter((r) => r.type === "entrada").reduce((a, r) => a + r.amountNum, 0);
    const des = rows.filter((r) => r.type === "saida").reduce((a, r) => a + r.amountNum, 0);
    return { rec, des, res: rec - des };
  }, [rows]);

  const chartOptions = useMemo(() => {
    return catalog.chartAccounts
      .filter((c) => c.active && (form.type === "entrada" ? c.type === "receita" : c.type === "despesa"))
      .filter((c) => !form.groupId || String(c.groupId) === String(form.groupId));
  }, [catalog, form.type, form.groupId]);

  const groupOptions = useMemo(
    () => catalog.groups.filter((g) => g.active && (form.type === "entrada" ? g.type === "receita" : g.type === "despesa")),
    [catalog, form.type]
  );

  function openNew() {
    setEditing(null);
    setForm({ ...emptyForm, date: todayISO() });
    setError("");
    setShowModal(true);
  }

  function openEdit(tx: Tx) {
    setEditing(tx);
    setForm({
      date: tx.date,
      type: tx.type,
      entityId: tx.entityId ? String(tx.entityId) : "",
      groupId: tx.groupId ? String(tx.groupId) : "",
      chartAccountId: tx.chartAccountId ? String(tx.chartAccountId) : "",
      description: tx.description,
      amount: String(tx.amountNum),
      paymentMethodId: tx.paymentMethodId ? String(tx.paymentMethodId) : "",
      financialAccountId: String(tx.financialAccountId),
      walletId: tx.walletId ? String(tx.walletId) : "",
      contactId: tx.contactId ? String(tx.contactId) : "",
      documentNumber: tx.documentNumber ?? "",
      attachmentUrl: tx.attachmentUrl ?? "",
      notes: tx.notes ?? "",
      splits: (tx.splits ?? []).map((s) => ({ walletId: String(s.walletId), amount: String(s.amountNum) })),
    });
    setError("");
    setShowModal(true);
  }

  async function uploadFile(f: File | undefined) {
    if (!f) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", f);
      const res = await fetch("/api/upload", { method: "POST", body: fd });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Falha no upload.");
      setForm((s) => ({ ...s, attachmentUrl: d.url }));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Falha no upload.");
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      const payload = {
        date: form.date,
        type: form.type,
        entityId: form.entityId ? Number(form.entityId) : null,
        groupId: form.groupId ? Number(form.groupId) : null,
        chartAccountId: form.chartAccountId ? Number(form.chartAccountId) : null,
        description: form.description,
        amount: Number(form.amount),
        paymentMethodId: form.paymentMethodId ? Number(form.paymentMethodId) : null,
        financialAccountId: Number(form.financialAccountId),
        walletId: form.walletId ? Number(form.walletId) : null,
        contactId: form.contactId ? Number(form.contactId) : null,
        documentNumber: form.documentNumber || null,
        attachmentUrl: form.attachmentUrl || null,
        notes: form.notes || null,
        splits: form.splits.filter((s) => s.walletId && s.amount).map((s) => ({ walletId: Number(s.walletId), amount: Number(s.amount) })),
      };
      if (editing) await api(`/api/transactions?id=${editing.id}`, { method: "PUT", body: JSON.stringify(payload) });
      else await api("/api/transactions", { method: "POST", body: JSON.stringify(payload) });
      setShowModal(false);
      load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Erro ao salvar.");
    } finally {
      setSaving(false);
    }
  }

  async function doAction(tx: Tx, action: string) {
    const labels: Record<string, string> = { cancel: "cancelar", restore: "restaurar", delete: "EXCLUIR definitivamente" };
    if (!confirm(`Deseja ${labels[action] ?? action} o lançamento #${tx.id}?`)) return;
    try {
      if (action === "delete") await api(`/api/transactions?id=${tx.id}`, { method: "DELETE" });
      else await api(`/api/transactions?id=${tx.id}&action=${action}`, { method: "PUT" });
      load();
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : "Erro.");
    }
  }

  function handleExport(kind: "pdf" | "excel") {
    const head = ["Data", "Tipo", "Descrição", "Categoria", "Conta", "Carteira", "Valor", "Saldo após"];
    const body = rows.map((r) => [
      new Date(r.date + "T12:00:00").toLocaleDateString("pt-BR"),
      r.type === "entrada" ? "Entrada" : "Saída",
      r.description,
      r.chartName ?? "—",
      r.accountName ?? "—",
      r.splits?.length ? r.splits.map((s) => `${s.walletName} (${brl(s.amountNum)})`).join("; ") : r.walletName ?? "Livres",
      brl(r.amountNum),
      brl(r.runningBalance),
    ]);
    if (kind === "excel") {
      exportExcel("lancamentos.xlsx", [
        {
          name: "Lançamentos",
          rows: rows.map((r) => ({
            Data: r.date,
            Tipo: r.type,
            Descrição: r.description,
            Categoria: r.chartName ?? "",
            Conta: r.accountName ?? "",
            Carteira: r.splits?.length ? r.splits.map((s) => `${s.walletName}:${s.amountNum}`).join(";") : r.walletName ?? "",
            Valor: r.amountNum,
            "Saldo após": r.runningBalance,
            Status: r.status,
          })),
        },
      ]);
    } else {
      exportPDF({
        filename: "lancamentos.pdf",
        title: "Lançamentos Financeiros",
        subtitle: `Período: ${fFrom || "…"} a ${fTo || "…"} · ${rows.length} registros`,
        meta: [`Receitas: ${brl(totals.rec)}`, `Despesas: ${brl(totals.des)}`, `Resultado: ${brl(totals.res)}`],
        sections: [{ title: "Movimentações", head, body, foot: [["", "", "", "", "", "Resultado", brl(totals.res), ""]] }],
      });
    }
  }

  const splitSum = form.splits.reduce((a, s) => a + (Number(s.amount) || 0), 0);
  const splitDiff = (Number(form.amount) || 0) - splitSum;

  return (
    <AppShell>
      <PageHeader
        title="Lançamentos Financeiros"
        subtitle="Registro de entradas e saídas com categoria, carteira e comprovante"
        actions={
          <>
            <Btn variant="outline" onClick={() => handleExport("excel")}><FileSpreadsheet className="h-4 w-4" /> Excel</Btn>
            <Btn variant="outline" onClick={() => handleExport("pdf")}><FileDown className="h-4 w-4" /> PDF</Btn>
            {canWrite && <Btn onClick={openNew}><Plus className="h-4 w-4" /> Novo lançamento</Btn>}
          </>
        }
      />

      <Card className="mb-4 p-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
          <Field label="De"><input type="date" className={inputCls} value={fFrom} onChange={(e) => setFFrom(e.target.value)} /></Field>
          <Field label="Até"><input type="date" className={inputCls} value={fTo} onChange={(e) => setFTo(e.target.value)} /></Field>
          <Field label="Tipo">
            <select className={inputCls} value={fType} onChange={(e) => setFType(e.target.value)}>
              <option value="">Todos</option>
              <option value="entrada">Entradas</option>
              <option value="saida">Saídas</option>
            </select>
          </Field>
          <Field label="Entidade">
            <select className={inputCls} value={fEntity} onChange={(e) => setFEntity(e.target.value)}>
              <option value="">Todas</option>
              {catalog.entities.map((e) => <option key={e.id} value={e.id}>{e.shortName || e.name}</option>)}
            </select>
          </Field>
          <Field label="Conta">
            <select className={inputCls} value={fAccount} onChange={(e) => setFAccount(e.target.value)}>
              <option value="">Todas</option>
              {catalog.financialAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
          <Field label="Carteira">
            <select className={inputCls} value={fWallet} onChange={(e) => setFWallet(e.target.value)}>
              <option value="">Todas</option>
              {catalog.wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </Field>
          <Field label="Status">
            <select className={inputCls} value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
              <option value="ativo">Ativos</option>
              <option value="cancelado">Cancelados</option>
              <option value="all">Todos</option>
            </select>
          </Field>
          <Field label="Buscar">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <input className={`${inputCls} pl-8`} value={fQ} onChange={(e) => setFQ(e.target.value)} placeholder="Descrição, doc…" />
            </div>
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Btn onClick={load}>Filtrar</Btn>
          <div className="flex flex-wrap gap-2 text-sm">
            <Badge tone="green">Receitas: {brl(totals.rec)}</Badge>
            <Badge tone="red">Despesas: {brl(totals.des)}</Badge>
            <Badge tone={totals.res >= 0 ? "green" : "red"}>Resultado: {brl(totals.res)}</Badge>
            <Badge tone="slate">{rows.length} registros</Badge>
          </div>
        </div>
      </Card>

      {loading ? <Empty message="Carregando lançamentos…" /> : rows.length === 0 ? <Empty /> : (
        <TableWrap>
          <table className="w-full border-collapse bg-white text-sm">
            <thead>
              <tr>
                <th className={thCls}>Data</th>
                <th className={thCls}>Tipo</th>
                <th className={thCls}>Descrição</th>
                <th className={thCls}>Categoria</th>
                <th className={thCls}>Conta</th>
                <th className={thCls}>Carteira</th>
                <th className={thCls}>Valor</th>
                <th className={thCls}>Saldo após</th>
                <th className={thCls}>Ações</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className={tdCls}>{fmtDate(r.date)}</td>
                  <td className={tdCls}>
                    <Badge tone={r.type === "entrada" ? "green" : "red"}>{r.type === "entrada" ? "Entrada" : "Saída"}</Badge>
                  </td>
                  <td className={`${tdCls} max-w-[240px] truncate`} title={r.description}>
                    {r.description}
                    {r.attachmentUrl && <a href={r.attachmentUrl} target="_blank" className="ml-1 inline text-sky-600"><Paperclip className="inline h-3.5 w-3.5" /></a>}
                    {r.status === "cancelado" && <Badge tone="slate">cancelado</Badge>}
                    {r.origin && ORIGIN_BADGE[r.origin] && <span className="ml-1"><Badge tone={ORIGIN_BADGE[r.origin].tone}>{ORIGIN_BADGE[r.origin].label}</Badge></span>}
                  </td>
                  <td className={tdCls}>{r.chartName ?? "—"}</td>
                  <td className={tdCls}>{r.accountName ?? "—"}</td>
                  <td className={tdCls}>
                    {r.splits?.length
                      ? <span title={r.splits.map((s) => `${s.walletName}: ${brl(s.amountNum)}`).join(" | ")}>{r.splits.length} destinações</span>
                      : r.walletName ?? <span className="text-slate-400">Livres</span>}
                  </td>
                  <td className={`${tdCls} text-right font-bold ${r.type === "entrada" ? "text-emerald-700" : "text-red-700"}`}>
                    {r.type === "entrada" ? "+" : "−"}{brl(r.amountNum)}
                  </td>
                  <td className={`${tdCls} text-right ${r.runningBalance < 0 ? "text-red-600" : "text-slate-700"}`}>{brl(r.runningBalance)}</td>
                  <td className={tdCls}>
                    <div className="flex gap-1">
                      {r.origin === "caixa_diario" ? (
                        <span className="text-xs text-slate-400" title="Lançamentos do Caixa Diário são imutáveis; correções são feitas por ajuste no Caixa Diário.">bloqueado</span>
                      ) : (<>
                      {canWrite && r.status === "ativo" && (
                        <>
                          <button onClick={() => openEdit(r)} className="rounded p-1.5 text-slate-600 hover:bg-slate-200" title="Editar"><Pencil className="h-4 w-4" /></button>
                          <button onClick={() => doAction(r, "cancel")} className="rounded p-1.5 text-amber-600 hover:bg-amber-100" title="Cancelar"><Ban className="h-4 w-4" /></button>
                        </>
                      )}
                      {canWrite && r.status === "cancelado" && (
                        <button onClick={() => doAction(r, "restore")} className="rounded p-1.5 text-emerald-600 hover:bg-emerald-100" title="Restaurar"><RotateCcw className="h-4 w-4" /></button>
                      )}
                      {isAdmin && (
                        <button onClick={() => doAction(r, "delete")} className="rounded p-1.5 text-red-600 hover:bg-red-100" title="Excluir (admin)"><Trash2 className="h-4 w-4" /></button>
                      )}
                      </>)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}

      {showModal && (
        <Modal title={editing ? `Editar lançamento #${editing.id}` : "Novo lançamento"} onClose={() => setShowModal(false)} wide>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Data *"><input type="date" className={inputCls} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
            <Field label="Tipo *">
              <select className={inputCls} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value, groupId: "", chartAccountId: "", splits: [] })}>
                <option value="entrada">Entrada (receita)</option>
                <option value="saida">Saída (despesa)</option>
              </select>
            </Field>
            <Field label="Valor (R$) *"><input type="number" step="0.01" min="0" className={inputCls} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="0,00" /></Field>
            <Field label="Descrição / Histórico *" className="sm:col-span-2 lg:col-span-3">
              <input className={inputCls} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Ex.: Mensalidade Maria — Jan/2026" />
            </Field>
            <Field label="Entidade">
              <select className={inputCls} value={form.entityId} onChange={(e) => setForm({ ...form, entityId: e.target.value })}>
                <option value="">—</option>
                {catalog.entities.filter((e) => e.active).map((e) => <option key={e.id} value={e.id}>{e.shortName || e.name}</option>)}
              </select>
            </Field>
            <Field label="Grupo de conta">
              <select className={inputCls} value={form.groupId} onChange={(e) => setForm({ ...form, groupId: e.target.value, chartAccountId: "" })}>
                <option value="">—</option>
                {groupOptions.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </Field>
            <Field label="Conta analítica">
              <select className={inputCls} value={form.chartAccountId} onChange={(e) => setForm({ ...form, chartAccountId: e.target.value })}>
                <option value="">—</option>
                {chartOptions.map((c) => <option key={c.id} value={c.id}>{c.code ? `${c.code} · ` : ""}{c.name}</option>)}
              </select>
            </Field>
            <Field label="Conta financeira *">
              <select className={inputCls} value={form.financialAccountId} onChange={(e) => setForm({ ...form, financialAccountId: e.target.value })}>
                <option value="">Selecione…</option>
                {catalog.financialAccounts.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
            <Field label="Forma de pagamento">
              <select className={inputCls} value={form.paymentMethodId} onChange={(e) => setForm({ ...form, paymentMethodId: e.target.value })}>
                <option value="">—</option>
                {catalog.paymentMethods.filter((m) => m.active).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </Field>
            <Field label={form.type === "entrada" ? "Carteira (se sem divisão)" : "Retirar da carteira *"}>
              <select className={inputCls} value={form.walletId} onChange={(e) => setForm({ ...form, walletId: e.target.value })} disabled={form.type === "entrada" && form.splits.length > 0}>
                <option value="">Recursos Livres</option>
                {catalog.wallets.filter((w) => w.active).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </Field>
            <Field label="Pessoa / Fornecedor">
              <select className={inputCls} value={form.contactId} onChange={(e) => setForm({ ...form, contactId: e.target.value })}>
                <option value="">—</option>
                {catalog.contacts.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Nº documento / comprovante"><input className={inputCls} value={form.documentNumber} onChange={(e) => setForm({ ...form, documentNumber: e.target.value })} /></Field>
            <Field label="Comprovante (PDF/imagem)">
              <div className="flex items-center gap-2">
                <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" className="text-xs" onChange={(e) => uploadFile(e.target.files?.[0])} />
                {uploading && <span className="text-xs text-slate-500">Enviando…</span>}
                {form.attachmentUrl && <a href={form.attachmentUrl} target="_blank" className="text-xs font-semibold text-sky-700">ver</a>}
              </div>
            </Field>
            <Field label="Observações" className="sm:col-span-2 lg:col-span-3">
              <textarea className={inputCls} rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </Field>
          </div>

          {form.type === "entrada" && (
            <div className="mt-4 rounded-xl bg-slate-50 p-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-bold text-[#1b2547]">Dividir receita entre carteiras (opcional)</p>
                <Btn variant="outline" onClick={() => setForm({ ...form, splits: [...form.splits, { walletId: "", amount: "" }] })}>+ destinação</Btn>
              </div>
              {form.splits.length === 0 && <p className="text-xs text-slate-500">Sem divisão, o valor vai para a carteira selecionada acima (ou Recursos Livres).</p>}
              {form.splits.map((s, i) => (
                <div key={i} className="mb-2 grid grid-cols-[1fr_160px_40px] gap-2">
                  <select className={inputCls} value={s.walletId} onChange={(e) => { const sp = [...form.splits]; sp[i].walletId = e.target.value; setForm({ ...form, splits: sp }); }}>
                    <option value="">Selecione a carteira…</option>
                    {catalog.wallets.filter((w) => w.active).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                  <input type="number" step="0.01" min="0" className={inputCls} placeholder="Valor" value={s.amount} onChange={(e) => { const sp = [...form.splits]; sp[i].amount = e.target.value; setForm({ ...form, splits: sp }); }} />
                  <button className="rounded-lg bg-red-100 font-bold text-red-700" onClick={() => setForm({ ...form, splits: form.splits.filter((_, j) => j !== i) })}>×</button>
                </div>
              ))}
              {form.splits.length > 0 && (
                <p className={`text-sm font-semibold ${Math.abs(splitDiff) < 0.01 ? "text-emerald-700" : "text-red-700"}`}>
                  Destinado: {brl(splitSum)} · Entrada: {brl(Number(form.amount) || 0)} · Diferença: {brl(splitDiff)}
                </p>
              )}
            </div>
          )}

          {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{error}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <Btn variant="ghost" onClick={() => setShowModal(false)}>Cancelar</Btn>
            <Btn onClick={save} disabled={saving}>{saving ? "Salvando…" : editing ? "Salvar alterações" : "Registrar lançamento"}</Btn>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}
