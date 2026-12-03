"use client";

import { useState } from "react";
import Link from "next/link";
import AppShell from "@/components/AppShell";
import { Alert, Badge, Btn, Card, Empty, Field, Modal, PageHeader, TableWrap, inputCls, tdCls, thCls } from "@/components/ui";
import { ImportHeader, ImportStatusBadge, ReadonlyLines, type ImportInfo, type StatementLine } from "@/components/statements";
import { api, useApiData, useCatalog, useUser } from "@/lib/client";
import { can } from "@/lib/permissions";
import { fmtDateTime } from "@/lib/format";
import { IMPORT_STATUS_LABELS } from "@/lib/statements/operations";
import { exportExcel } from "@/lib/export";
import { Eye, FileSpreadsheet, FileUp } from "lucide-react";

export default function HistoricoImportacoesPage() {
  const { user } = useUser();
  const { catalog } = useCatalog();
  const [filters, setFilters] = useState({ from: "", to: "", accountId: "", status: "" });
  const [query, setQuery] = useState("");
  const { data, loading, error: loadError, reload } = useApiData<{ imports: ImportInfo[] }>(`/api/extratos?${query}`);
  const rows = data?.imports ?? [];
  const [detail, setDetail] = useState<{ import: ImportInfo; lines: StatementLine[] } | null>(null);
  const [actionError, setError] = useState("");
  const error = actionError || loadError;

  function load() {
    const q = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
    if (q === query) reload();
    else setQuery(q);
  }

  async function open(id: number) {
    try {
      setDetail(await api(`/api/extratos?id=${id}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro.");
    }
  }

  function exportXlsx() {
    exportExcel("historico-importacoes.xlsx", [
      { name: "Importações", rows: rows.map((r) => ({ ID: r.id, Arquivo: r.fileName, "Data/hora": fmtDateTime(r.createdAt), Usuário: r.createdByName, Conta: r.accountName, Situação: IMPORT_STATUS_LABELS[r.status]?.label ?? r.status, Identificadas: r.totalDetected, Importadas: r.totalImported, Ignoradas: r.totalIgnored, Duplicadas: r.totalDuplicates })) },
    ]);
  }

  const canImport = can(user, "statement.import");

  return (
    <AppShell>
      <PageHeader
        title="Histórico de Importações"
        subtitle="Todos os extratos enviados, com rastreabilidade do arquivo original"
        actions={
          <>
            <Btn variant="outline" onClick={exportXlsx}><FileSpreadsheet className="h-4 w-4" /> Excel</Btn>
            {canImport && <Link href="/extratos"><Btn><FileUp className="h-4 w-4" /> Importar extrato</Btn></Link>}
          </>
        }
      />
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <Card className="mb-4 p-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Field label="De"><input type="date" className={inputCls} value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></Field>
          <Field label="Até"><input type="date" className={inputCls} value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></Field>
          <Field label="Conta">
            <select className={inputCls} value={filters.accountId} onChange={(e) => setFilters({ ...filters, accountId: e.target.value })}>
              <option value="">Todas</option>
              {catalog.financialAccounts.filter((a) => a.type !== "caixa").map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
          <Field label="Situação">
            <select className={inputCls} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
              <option value="">Todas</option>
              {Object.entries(IMPORT_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </Field>
          <div className="flex items-end"><Btn onClick={load} className="w-full">Filtrar</Btn></div>
        </div>
      </Card>

      {loading ? <Empty message="Carregando…" /> : rows.length === 0 ? <Empty message="Nenhuma importação encontrada." /> : (
        <TableWrap>
          <table className="w-full border-collapse bg-white">
            <thead>
              <tr>
                <th className={thCls}>Arquivo</th><th className={thCls}>Data e horário</th><th className={thCls}>Usuário</th><th className={thCls}>Conta</th>
                <th className={thCls}>Identificadas</th><th className={thCls}>Importadas</th><th className={thCls}>Ignoradas</th><th className={thCls}>Duplicadas</th>
                <th className={thCls}>Situação</th><th className={thCls}></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className={`${tdCls} max-w-[220px] truncate font-semibold`} title={r.fileName}>{r.fileName}</td>
                  <td className={tdCls}>{fmtDateTime(r.createdAt)}</td>
                  <td className={tdCls}>{r.createdByName}</td>
                  <td className={tdCls}>{r.accountName}</td>
                  <td className={`${tdCls} text-center`}>{r.totalDetected}</td>
                  <td className={`${tdCls} text-center text-emerald-700`}>{r.totalImported}</td>
                  <td className={`${tdCls} text-center`}>{r.totalIgnored}</td>
                  <td className={`${tdCls} text-center`}>{r.totalDuplicates > 0 ? <Badge tone="red">{r.totalDuplicates}</Badge> : 0}</td>
                  <td className={tdCls}><ImportStatusBadge status={r.status} /></td>
                  <td className={tdCls}>
                    <div className="flex gap-1">
                      <button onClick={() => open(r.id)} className="rounded p-1.5 text-slate-600 hover:bg-slate-200" title="Detalhes"><Eye className="h-4 w-4" /></button>
                      {canImport && (r.status === "em_revisao" || r.status === "erro") && (
                        <Link href={`/extratos?id=${r.id}`} className="rounded px-2 py-1 text-xs font-semibold text-[#1b2547] hover:bg-slate-200">
                          {r.status === "erro" ? "Tentar novamente" : "Continuar conferência"}
                        </Link>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}

      {detail && (
        <Modal title={`Importação #${detail.import.id}`} onClose={() => setDetail(null)} wide>
          <div className="space-y-3">
            <ImportHeader info={detail.import} />
            {detail.import.errorMessage && <Alert>{detail.import.errorMessage}</Alert>}
            {detail.import.warnings.map((w, i) => <Alert key={i} tone="amber">{w}</Alert>)}
            <div className="flex flex-wrap gap-2 text-sm">
              <Badge tone="slate">Identificadas: {detail.import.totalDetected}</Badge>
              <Badge tone="green">Importadas: {detail.import.totalImported}</Badge>
              <Badge tone="gold">Ignoradas: {detail.import.totalIgnored}</Badge>
              <Badge tone="red">Duplicadas: {detail.import.totalDuplicates}</Badge>
              <Badge tone="blue">Tentativas de leitura: {detail.import.attempts}</Badge>
            </div>
            {detail.lines.length ? <ReadonlyLines lines={detail.lines} /> : <Empty message="Nenhuma movimentação identificada." />}
          </div>
        </Modal>
      )}
    </AppShell>
  );
}
