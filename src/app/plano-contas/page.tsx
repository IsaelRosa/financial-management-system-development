"use client";

import { useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Btn, Card, Field, Modal, PageHeader, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { api, useCatalog, useUser } from "@/lib/client";
import { Pencil, Plus, Trash2 } from "lucide-react";

export default function PlanoContasPage() {
  const { catalog, reload } = useCatalog();
  const { user } = useUser();
  const canWrite = user?.role === "admin" || user?.role === "financeiro";
  const isAdmin = user?.role === "admin";
  const [tab, setTab] = useState<"receita" | "despesa">("receita");
  const [showGroup, setShowGroup] = useState(false);
  const [showAcc, setShowAcc] = useState(false);
  const [editingGroup, setEditingGroup] = useState<{ id: number; name: string; code: string | null; active: boolean } | null>(null);
  const [editingAcc, setEditingAcc] = useState<{ id: number; name: string; code: string | null; groupId: number | null; active: boolean } | null>(null);
  const [gForm, setGForm] = useState({ name: "", code: "", active: true });
  const [aForm, setAForm] = useState({ name: "", code: "", groupId: "", active: true });
  const [error, setError] = useState("");

  const groups = catalog.groups.filter((g) => g.type === tab);
  const accs = catalog.chartAccounts.filter((c) => c.type === tab);

  function openNewGroup() {
    setEditingGroup(null);
    setGForm({ name: "", code: "", active: true });
    setError("");
    setShowGroup(true);
  }
  function openEditGroup(g: { id: number; name: string; code: string | null; active: boolean }) {
    setEditingGroup(g);
    setGForm({ name: g.name, code: g.code ?? "", active: g.active });
    setError("");
    setShowGroup(true);
  }
  async function saveGroup() {
    setError("");
    try {
      const payload = { type: tab, name: gForm.name, code: gForm.code || null, active: gForm.active };
      if (editingGroup) await api(`/api/catalog?resource=groups&id=${editingGroup.id}`, { method: "PUT", body: JSON.stringify(payload) });
      else await api("/api/catalog?resource=groups", { method: "POST", body: JSON.stringify(payload) });
      setShowGroup(false);
      reload();
    } catch (e: unknown) { setError(e instanceof Error ? e.message : "Erro."); }
  }

  function openNewAcc() {
    setEditingAcc(null);
    setAForm({ name: "", code: "", groupId: "", active: true });
    setError("");
    setShowAcc(true);
  }
  function openEditAcc(a: { id: number; name: string; code: string | null; groupId: number | null; active: boolean }) {
    setEditingAcc(a);
    setAForm({ name: a.name, code: a.code ?? "", groupId: a.groupId ? String(a.groupId) : "", active: a.active });
    setError("");
    setShowAcc(true);
  }
  async function saveAcc() {
    setError("");
    try {
      const payload = { type: tab, name: aForm.name, code: aForm.code || null, groupId: aForm.groupId ? Number(aForm.groupId) : null, active: aForm.active };
      if (editingAcc) await api(`/api/catalog?resource=chart&id=${editingAcc.id}`, { method: "PUT", body: JSON.stringify(payload) });
      else await api("/api/catalog?resource=chart", { method: "POST", body: JSON.stringify(payload) });
      setShowAcc(false);
      reload();
    } catch (e: unknown) { setError(e instanceof Error ? e.message : "Erro."); }
  }
  async function del(resource: string, id: number, name: string) {
    if (!confirm(`Excluir "${name}"?`)) return;
    try {
      await api(`/api/catalog?resource=${resource}&id=${id}`, { method: "DELETE" });
      reload();
    } catch (e: unknown) { alert(e instanceof Error ? e.message : "Erro."); }
  }

  return (
    <AppShell>
      <PageHeader title="Plano de Contas" subtitle="Grupos e contas analíticas de receitas e despesas" />
      <div className="mb-4 flex gap-2">
        <Btn variant={tab === "receita" ? "primary" : "outline"} onClick={() => setTab("receita")}>Receitas</Btn>
        <Btn variant={tab === "despesa" ? "primary" : "outline"} onClick={() => setTab("despesa")}>Despesas</Btn>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card className="p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#1b2547]">Grupos ({groups.length})</h3>
            {canWrite && <Btn variant="outline" onClick={openNewGroup}><Plus className="h-4 w-4" /> Grupo</Btn>}
          </div>
          <TableWrap>
            <table className="w-full border-collapse bg-white">
              <thead><tr><th className={thCls}>Código</th><th className={thCls}>Nome</th><th className={thCls}>Status</th>{canWrite && <th className={thCls}>Ações</th>}</tr></thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g.id} className="border-t border-slate-100">
                    <td className={tdCls}>{g.code ?? "—"}</td>
                    <td className={`${tdCls} font-semibold`}>{g.name}</td>
                    <td className={tdCls}>{g.active ? <Badge tone="green">ativa</Badge> : <Badge tone="slate">inativa</Badge>}</td>
                    {canWrite && (
                      <td className={tdCls}>
                        <div className="flex gap-1">
                          <button onClick={() => openEditGroup(g)} className="rounded p-1.5 text-slate-600 hover:bg-slate-200"><Pencil className="h-4 w-4" /></button>
                          {isAdmin && <button onClick={() => del("groups", g.id, g.name)} className="rounded p-1.5 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Card>

        <Card className="p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#1b2547]">Contas analíticas ({accs.length})</h3>
            {canWrite && <Btn variant="outline" onClick={openNewAcc}><Plus className="h-4 w-4" /> Conta</Btn>}
          </div>
          <TableWrap>
            <table className="w-full border-collapse bg-white">
              <thead><tr><th className={thCls}>Código</th><th className={thCls}>Nome</th><th className={thCls}>Grupo</th><th className={thCls}>Status</th>{canWrite && <th className={thCls}>Ações</th>}</tr></thead>
              <tbody>
                {accs.map((a) => (
                  <tr key={a.id} className="border-t border-slate-100">
                    <td className={tdCls}>{a.code ?? "—"}</td>
                    <td className={`${tdCls} font-semibold`}>{a.name}</td>
                    <td className={tdCls}>{a.groupId ? catalog.groups.find((g) => g.id === a.groupId)?.name ?? "—" : "—"}</td>
                    <td className={tdCls}>{a.active ? <Badge tone="green">ativa</Badge> : <Badge tone="slate">inativa</Badge>}</td>
                    {canWrite && (
                      <td className={tdCls}>
                        <div className="flex gap-1">
                          <button onClick={() => openEditAcc(a)} className="rounded p-1.5 text-slate-600 hover:bg-slate-200"><Pencil className="h-4 w-4" /></button>
                          {isAdmin && <button onClick={() => del("chart", a.id, a.name)} className="rounded p-1.5 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Card>
      </div>

      {showGroup && (
        <Modal title={editingGroup ? "Editar grupo" : "Novo grupo"} onClose={() => setShowGroup(false)}>
          <div className="space-y-3">
            <Field label="Nome *"><input className={inputCls} value={gForm.name} onChange={(e) => setGForm({ ...gForm, name: e.target.value })} /></Field>
            <Field label="Código"><input className={inputCls} value={gForm.code} onChange={(e) => setGForm({ ...gForm, code: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={gForm.active} onChange={(e) => setGForm({ ...gForm, active: e.target.checked })} /> Ativo</label>
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setShowGroup(false)}>Cancelar</Btn>
              <Btn onClick={saveGroup}>Salvar</Btn>
            </div>
          </div>
        </Modal>
      )}
      {showAcc && (
        <Modal title={editingAcc ? "Editar conta" : "Nova conta analítica"} onClose={() => setShowAcc(false)}>
          <div className="space-y-3">
            <Field label="Nome *"><input className={inputCls} value={aForm.name} onChange={(e) => setAForm({ ...aForm, name: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Código"><input className={inputCls} value={aForm.code} onChange={(e) => setAForm({ ...aForm, code: e.target.value })} /></Field>
              <Field label="Grupo">
                <select className={inputCls} value={aForm.groupId} onChange={(e) => setAForm({ ...aForm, groupId: e.target.value })}>
                  <option value="">—</option>
                  {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={aForm.active} onChange={(e) => setAForm({ ...aForm, active: e.target.checked })} /> Ativa</label>
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setShowAcc(false)}>Cancelar</Btn>
              <Btn onClick={saveAcc}>Salvar</Btn>
            </div>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}
