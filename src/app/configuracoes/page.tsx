"use client";

import { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { Btn, Card, Empty, Field, PageHeader, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { api, useCatalog, useUser } from "@/lib/client";
import { fmtDateTime } from "@/lib/format";
import { exportExcel } from "@/lib/export";
import { Download, KeyRound, ShieldCheck } from "lucide-react";

export default function ConfiguracoesPage() {
  const { catalog, reload } = useCatalog();
  const { user } = useUser();
  const isAdmin = user?.role === "admin";
  const [orgName, setOrgName] = useState("");
  const [allowNeg, setAllowNeg] = useState(false);
  const [msg, setMsg] = useState("");
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [pwMsg, setPwMsg] = useState("");
  const [logs, setLogs] = useState<{ id: number; createdAt: string; userName: string; action: string; tableName: string | null; recordId: number | null; justification: string | null }[]>([]);

  useEffect(() => {
    setOrgName(catalog.settings?.org_name ?? "");
    setAllowNeg(catalog.settings?.allow_negative_wallet === "true");
  }, [catalog]);

  useEffect(() => {
    if (isAdmin) api("/api/audit").then((d) => setLogs(d.logs)).catch(() => {});
  }, [isAdmin]);

  async function saveSettings() {
    setMsg("");
    try {
      await api("/api/catalog?resource=settings", { method: "POST", body: JSON.stringify({ key: "org_name", value: orgName }) });
      await api("/api/catalog?resource=settings", { method: "POST", body: JSON.stringify({ key: "allow_negative_wallet", value: String(allowNeg) }) });
      setMsg("Configurações salvas.");
      reload();
    } catch (e: unknown) { setMsg(e instanceof Error ? e.message : "Erro."); }
  }

  async function changePw() {
    setPwMsg("");
    if (pw.next !== pw.confirm) { setPwMsg("A confirmação não confere."); return; }
    try {
      await api("/api/auth?action=change-password", { method: "POST", body: JSON.stringify({ current: pw.current, next: pw.next }) });
      setPwMsg("Senha alterada com sucesso.");
      setPw({ current: "", next: "", confirm: "" });
    } catch (e: unknown) { setPwMsg(e instanceof Error ? e.message : "Erro."); }
  }

  async function backup() {
    try {
      const [tx, rep, wallets, titles] = await Promise.all([
        api("/api/transactions?status=all&limit=2000"),
        api(`/api/reports?from=2000-01-01&to=2100-12-31&year=${new Date().getFullYear()}`),
        api("/api/wallets"),
        api("/api/titles?kind=pagar"),
      ]);
      exportExcel(`backup-ime-${new Date().toISOString().slice(0, 10)}.xlsx`, [
        { name: "Lançamentos", rows: tx.transactions.map((t: Record<string, unknown>) => ({ id: t.id, data: t.date, tipo: t.type, descricao: t.description, valor: t.amountNum, status: t.status })) },
        { name: "Carteiras", rows: wallets.wallets.map((w: Record<string, unknown>) => ({ nome: w.name, inicial: w.inicial, recebido: w.recebido, utilizado: w.utilizado, saldo: w.saldo })) },
        { name: "Contas a pagar", rows: titles.items.map((t: Record<string, unknown>) => ({ descricao: t.description, vencimento: t.dueDate, valor: t.amountNum, status: t.status })) },
        { name: "Anual", rows: rep.annual.map((a: Record<string, unknown>) => a) },
      ]);
    } catch (e: unknown) { alert(e instanceof Error ? e.message : "Erro no backup."); }
  }

  return (
    <AppShell>
      <PageHeader title="Configurações" subtitle="Preferências do sistema, segurança e auditoria" />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card className="p-4">
          <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Dados institucionais</h3>
          <Field label="Nome da organização">
            <input className={inputCls} value={orgName} onChange={(e) => setOrgName(e.target.value)} disabled={!isAdmin} />
          </Field>
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={allowNeg} onChange={(e) => setAllowNeg(e.target.checked)} disabled={!isAdmin} />
            <span><strong>Permitir saldo negativo em carteiras</strong><br /><span className="text-xs text-slate-500">Se desmarcado, despesas com saldo insuficiente na carteira são bloqueadas (administradores sempre podem).</span></span>
          </label>
          {isAdmin && <div className="mt-3"><Btn onClick={saveSettings}>Salvar configurações</Btn></div>}
          {msg && <p className="mt-2 text-sm font-medium text-emerald-700">{msg}</p>}
          {!isAdmin && <p className="mt-2 text-xs text-slate-500">Apenas administradores podem alterar estas configurações.</p>}
        </Card>

        <Card className="p-4">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-[#1b2547]"><KeyRound className="h-4 w-4" /> Trocar minha senha</h3>
          <div className="space-y-3">
            <Field label="Senha atual"><input type="password" className={inputCls} value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Nova senha"><input type="password" className={inputCls} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
              <Field label="Confirmar"><input type="password" className={inputCls} value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
            </div>
            <Btn onClick={changePw}>Alterar senha</Btn>
            {pwMsg && <p className="text-sm font-medium text-slate-700">{pwMsg}</p>}
          </div>
        </Card>

        <Card className="p-4">
          <h3 className="mb-2 text-sm font-bold text-[#1b2547]">Backup e recuperação</h3>
          <p className="mb-3 text-sm text-slate-500">Exporte uma cópia completa dos dados (lançamentos, carteiras, títulos e anual) em planilha para guarda externa.</p>
          <Btn variant="outline" onClick={backup}><Download className="h-4 w-4" /> Gerar backup (Excel)</Btn>
        </Card>

        <Card className="p-4">
          <h3 className="mb-2 flex items-center gap-2 text-sm font-bold text-[#1b2547]"><ShieldCheck className="h-4 w-4" /> Perfis de acesso</h3>
          <ul className="space-y-2 text-sm text-slate-600">
            <li><strong>Administrador:</strong> acesso completo, abre/fecha o Caixa Diário, autoriza ajustes, exclui registros e gerencia usuários e permissões.</li>
            <li><strong>Responsável financeira:</strong> lança, baixa títulos, importa extratos, registra entradas e saídas no caixa aberto e gera relatórios.</li>
            <li><strong>Secretária / Operacional:</strong> acessa apenas o Caixa Diário: registra entradas (e saídas, se autorizada), anexa comprovantes e consulta as próprias movimentações. Não edita, não exclui, não abre nem fecha o caixa.</li>
            <li><strong>Consulta:</strong> visualiza informações sem alterar dados.</li>
          </ul>
        </Card>
      </div>

      {isAdmin && (
        <Card className="mt-4 p-4">
          <h3 className="mb-3 text-sm font-bold text-[#1b2547]">Histórico de auditoria (últimas 300 ações)</h3>
          {logs.length === 0 ? <Empty message="Sem registros." /> : (
            <TableWrap>
              <table className="w-full border-collapse bg-white">
                <thead><tr><th className={thCls}>Data/hora</th><th className={thCls}>Usuário</th><th className={thCls}>Ação</th><th className={thCls}>Tabela</th><th className={thCls}>Registro</th><th className={thCls}>Justificativa</th></tr></thead>
                <tbody>
                  {logs.slice(0, 100).map((l) => (
                    <tr key={l.id} className="border-t border-slate-100">
                      <td className={tdCls}>{fmtDateTime(l.createdAt)}</td>
                      <td className={tdCls}>{l.userName}</td>
                      <td className={tdCls}>{l.action}</td>
                      <td className={tdCls}>{l.tableName ?? "—"}</td>
                      <td className={tdCls}>{l.recordId ?? "—"}</td>
                      <td className={`${tdCls} max-w-xs truncate`} title={l.justification ?? ""}>{l.justification ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      )}
    </AppShell>
  );
}
