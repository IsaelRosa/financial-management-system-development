"use client";

import { useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Btn, Card, Field, Modal, PageHeader, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { api, useCatalog, useUser } from "@/lib/client";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { ROLE_LABELS } from "@/lib/permissions";

type TabKey = "entities" | "contacts" | "methods" | "users";

const TABS: { key: TabKey; label: string }[] = [
  { key: "entities", label: "Entidades" },
  { key: "contacts", label: "Fornecedores e Responsáveis" },
  { key: "methods", label: "Formas de Pagamento" },
  { key: "users", label: "Usuários" },
];

export default function CadastrosPage() {
  const { catalog, reload } = useCatalog();
  const { user } = useUser();
  const canWrite = user?.role === "admin" || user?.role === "financeiro";
  const isAdmin = user?.role === "admin";
  const [tab, setTab] = useState<TabKey>("entities");
  const [show, setShow] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<Record<string, string | boolean>>({});
  const [error, setError] = useState("");

  const resource = tab === "entities" ? "entities" : tab === "contacts" ? "contacts" : tab === "methods" ? "methods" : "users";

  function openNew() {
    setEditingId(null);
    setForm(tab === "contacts" ? { kind: "fornecedor", active: true } : tab === "users" ? { role: "consulta", active: true } : { active: true });
    setError("");
    setShow(true);
  }
  function openEdit(id: number, data: Record<string, unknown>) {
    setEditingId(id);
    const f: Record<string, string | boolean> = {};
    for (const [k, v] of Object.entries(data)) f[k] = (v ?? "") as string | boolean;
    setForm(f);
    setError("");
    setShow(true);
  }
  async function save() {
    setError("");
    try {
      const payload: Record<string, unknown> = { ...form };
      if (tab === "users" && editingId && !payload.password) delete payload.password;
      if (editingId) await api(`/api/catalog?resource=${resource}&id=${editingId}`, { method: "PUT", body: JSON.stringify(payload) });
      else await api(`/api/catalog?resource=${resource}`, { method: "POST", body: JSON.stringify(payload) });
      setShow(false);
      reload();
    } catch (e: unknown) { setError(e instanceof Error ? e.message : "Erro."); }
  }
  async function del(id: number, name: string) {
    if (!confirm(`Excluir "${name}"?`)) return;
    try {
      await api(`/api/catalog?resource=${resource}&id=${id}`, { method: "DELETE" });
      reload();
    } catch (e: unknown) { alert(e instanceof Error ? e.message : "Erro."); }
  }

  const roleLabel = (r: string | null) => ROLE_LABELS[r ?? ""] ?? "Consulta";

  return (
    <AppShell>
      <PageHeader title="Cadastros" subtitle="Entidades, pessoas, formas de pagamento e usuários" />
      <div className="mb-4 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Btn key={t.key} variant={tab === t.key ? "primary" : "outline"} onClick={() => setTab(t.key)}>{t.label}</Btn>
        ))}
      </div>

      <Card className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#1b2547]">{TABS.find((t) => t.key === tab)?.label}</h3>
          {canWrite && (tab !== "users" || isAdmin) && <Btn onClick={openNew}><Plus className="h-4 w-4" /> Novo</Btn>}
        </div>

        {tab === "entities" && (
          <TableWrap><table className="w-full border-collapse bg-white">
            <thead><tr><th className={thCls}>Nome</th><th className={thCls}>Sigla</th><th className={thCls}>CNPJ</th><th className={thCls}>Status</th>{canWrite && <th className={thCls}>Ações</th>}</tr></thead>
            <tbody>{catalog.entities.map((e) => (
              <tr key={e.id} className="border-t border-slate-100">
                <td className={`${tdCls} font-semibold`}>{e.name}</td><td className={tdCls}>{e.shortName ?? "—"}</td>
                <td className={tdCls}>{e.cnpj ?? "—"}</td>
                <td className={tdCls}>{e.active ? <Badge tone="green">ativa</Badge> : <Badge tone="slate">inativa</Badge>}</td>
                {canWrite && <td className={tdCls}><div className="flex gap-1">
                  <button onClick={() => openEdit(e.id, { name: e.name, shortName: e.shortName, cnpj: e.cnpj, active: e.active })} className="rounded p-1.5 text-slate-600 hover:bg-slate-200"><Pencil className="h-4 w-4" /></button>
                  {isAdmin && <button onClick={() => del(e.id, e.name)} className="rounded p-1.5 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>}
                </div></td>}
              </tr>))}</tbody>
          </table></TableWrap>
        )}

        {tab === "contacts" && (
          <TableWrap><table className="w-full border-collapse bg-white">
            <thead><tr><th className={thCls}>Nome</th><th className={thCls}>Tipo</th><th className={thCls}>Documento</th><th className={thCls}>Telefone</th><th className={thCls}>E-mail</th>{canWrite && <th className={thCls}>Ações</th>}</tr></thead>
            <tbody>{catalog.contacts.map((c) => (
              <tr key={c.id} className="border-t border-slate-100">
                <td className={`${tdCls} font-semibold`}>{c.name}</td><td className={tdCls}>{c.kind}</td>
                <td className={tdCls}>{c.document ?? "—"}</td><td className={tdCls}>{c.phone ?? "—"}</td><td className={tdCls}>{c.email ?? "—"}</td>
                {canWrite && <td className={tdCls}><div className="flex gap-1">
                  <button onClick={() => openEdit(c.id, { name: c.name, kind: c.kind, document: c.document, phone: c.phone, email: c.email, active: c.active })} className="rounded p-1.5 text-slate-600 hover:bg-slate-200"><Pencil className="h-4 w-4" /></button>
                  {isAdmin && <button onClick={() => del(c.id, c.name)} className="rounded p-1.5 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>}
                </div></td>}
              </tr>))}</tbody>
          </table></TableWrap>
        )}

        {tab === "methods" && (
          <TableWrap><table className="w-full border-collapse bg-white">
            <thead><tr><th className={thCls}>Nome</th><th className={thCls}>Status</th>{canWrite && <th className={thCls}>Ações</th>}</tr></thead>
            <tbody>{catalog.paymentMethods.map((m) => (
              <tr key={m.id} className="border-t border-slate-100">
                <td className={`${tdCls} font-semibold`}>{m.name}</td>
                <td className={tdCls}>{m.active ? <Badge tone="green">ativa</Badge> : <Badge tone="slate">inativa</Badge>}</td>
                {canWrite && <td className={tdCls}><div className="flex gap-1">
                  <button onClick={() => openEdit(m.id, { name: m.name, active: m.active })} className="rounded p-1.5 text-slate-600 hover:bg-slate-200"><Pencil className="h-4 w-4" /></button>
                  {isAdmin && <button onClick={() => del(m.id, m.name)} className="rounded p-1.5 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>}
                </div></td>}
              </tr>))}</tbody>
          </table></TableWrap>
        )}

        {tab === "users" && (
          <TableWrap><table className="w-full border-collapse bg-white">
            <thead><tr><th className={thCls}>Nome</th><th className={thCls}>Usuário</th><th className={thCls}>Perfil</th><th className={thCls}>Status</th>{isAdmin && <th className={thCls}>Ações</th>}</tr></thead>
            <tbody>{catalog.users.map((u) => (
              <tr key={u.id} className="border-t border-slate-100">
                <td className={`${tdCls} font-semibold`}>{u.name}</td><td className={tdCls}>@{u.username}</td>
                <td className={tdCls}>
                  <Badge tone={u.role === "admin" ? "gold" : u.role === "financeiro" ? "blue" : u.role === "secretaria" ? "purple" : "slate"}>{roleLabel(u.role)}</Badge>
                  {u.role === "secretaria" && u.cashOutAllowed && <span className="ml-1"><Badge tone="amber">registra saídas</Badge></span>}
                </td>
                <td className={tdCls}>{u.active ? <Badge tone="green">ativo</Badge> : <Badge tone="slate">inativo</Badge>}</td>
                {isAdmin && <td className={tdCls}><div className="flex gap-1">
                  <button onClick={() => openEdit(u.id, { name: u.name, username: u.username, role: u.role, active: u.active, cashOutAllowed: !!u.cashOutAllowed })} className="rounded p-1.5 text-slate-600 hover:bg-slate-200"><Pencil className="h-4 w-4" /></button>
                  {u.id !== user?.id && <button onClick={() => del(u.id, u.name)} className="rounded p-1.5 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>}
                </div></td>}
              </tr>))}</tbody>
          </table></TableWrap>
        )}
      </Card>

      {show && (
        <Modal title={editingId ? "Editar" : "Novo"} onClose={() => setShow(false)}>
          <div className="space-y-3">
            {tab === "entities" && (
              <>
                <Field label="Nome *"><input className={inputCls} value={String(form.name ?? "")} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Sigla"><input className={inputCls} value={String(form.shortName ?? "")} onChange={(e) => setForm({ ...form, shortName: e.target.value })} /></Field>
                  <Field label="CNPJ"><input className={inputCls} value={String(form.cnpj ?? "")} onChange={(e) => setForm({ ...form, cnpj: e.target.value })} /></Field>
                </div>
              </>
            )}
            {tab === "contacts" && (
              <>
                <Field label="Nome *"><input className={inputCls} value={String(form.name ?? "")} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Tipo">
                    <select className={inputCls} value={String(form.kind ?? "fornecedor")} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                      <option value="fornecedor">Fornecedor</option><option value="responsavel">Responsável</option>
                      <option value="aluno">Aluno/Família</option><option value="padrinho">Padrinho</option><option value="outro">Outro</option>
                    </select>
                  </Field>
                  <Field label="Documento"><input className={inputCls} value={String(form.document ?? "")} onChange={(e) => setForm({ ...form, document: e.target.value })} /></Field>
                  <Field label="Telefone"><input className={inputCls} value={String(form.phone ?? "")} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
                  <Field label="E-mail"><input className={inputCls} value={String(form.email ?? "")} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
                </div>
              </>
            )}
            {tab === "methods" && (
              <Field label="Nome *"><input className={inputCls} value={String(form.name ?? "")} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            )}
            {tab === "users" && (
              <>
                <Field label="Nome *"><input className={inputCls} value={String(form.name ?? "")} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Usuário *"><input className={inputCls} value={String(form.username ?? "")} onChange={(e) => setForm({ ...form, username: e.target.value })} /></Field>
                  <Field label="Perfil">
                    <select className={inputCls} value={String(form.role ?? "consulta")} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                      <option value="admin">Administrador</option><option value="financeiro">Responsável financeira</option>
                      <option value="secretaria">Secretária / Operacional</option><option value="consulta">Consulta</option>
                    </select>
                  </Field>
                </div>
                {form.role === "secretaria" && (
                  <label className="flex items-start gap-2 rounded-lg bg-slate-50 p-3 text-sm">
                    <input type="checkbox" className="mt-1" checked={form.cashOutAllowed === true} onChange={(e) => setForm({ ...form, cashOutAllowed: e.target.checked })} />
                    <span><strong>Pode registrar saídas no Caixa Diário</strong><br /><span className="text-xs text-slate-500">Sem esta permissão, a secretária registra apenas entradas. Ela nunca pode abrir/fechar o caixa, editar ou excluir lançamentos.</span></span>
                  </label>
                )}
                <Field label={editingId ? "Nova senha (deixe vazio para manter)" : "Senha *"}><input type="password" className={inputCls} value={String(form.password ?? "")} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
              </>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.active !== false} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Ativo
            </label>
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setShow(false)}>Cancelar</Btn>
              <Btn onClick={save}>Salvar</Btn>
            </div>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}
