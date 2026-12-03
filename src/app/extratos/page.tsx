"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import AppShell from "@/components/AppShell";
import { Alert, Badge, Btn, Card, Empty, Field, FileDrop, Modal, PageHeader, Stat, inputCls } from "@/components/ui";
import { ImportHeader, LineStatusBadge, ReadonlyLines, type ImportInfo, type StatementLine } from "@/components/statements";
import { api, apiForm, ApiError, useCatalog, useUser } from "@/lib/client";
import { can } from "@/lib/permissions";
import { brl, fmtDate } from "@/lib/format";
import { ACCEPTED_EXTENSIONS, operationsFor, STATEMENT_OPERATIONS, type StatementOperation } from "@/lib/statements/operations";
import { CheckCheck, FileUp, History, Loader2, RefreshCw, XCircle } from "lucide-react";

type Detail = { import: ImportInfo; lines: StatementLine[] };
type Draft = { include: boolean; confirmDuplicate: boolean; description: string; type: "entrada" | "saida"; operation: string; chartAccountId: number | null };

const MAX_MB = 10;

function draftsFrom(lines: StatementLine[]): Record<number, Draft> {
  const out: Record<number, Draft> = {};
  for (const l of lines) {
    if (l.status !== "pendente" && l.status !== "duplicada") continue;
    // Linhas ignoradas em importação anterior começam desmarcadas (decisão do usuário é preservada).
    out[l.id] = { include: l.status === "pendente" && !l.reviewNote?.startsWith("Ignorada anteriormente"), confirmDuplicate: false, description: l.description, type: l.type, operation: l.operation, chartAccountId: l.chartAccountId };
  }
  return out;
}

function ImportPage() {
  const { user } = useUser();
  const { catalog } = useCatalog();
  const router = useRouter();
  const params = useSearchParams();
  const idParam = params.get("id");
  const canImport = can(user, "statement.import");

  const [accountId, setAccountId] = useState("");
  const [entityId, setEntityId] = useState("");
  const [forceOcr, setForceOcr] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<"" | "upload" | "confirm" | "retry" | "cancel" | "load">(idParam ? "load" : "");
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [bulkChart, setBulkChart] = useState("");
  const [showConfirm, setShowConfirm] = useState(false);
  const [result, setResult] = useState<{ imported: number; lateDuplicates: number[] } | null>(null);

  const bankAccounts = catalog.financialAccounts.filter((a) => a.active && a.type !== "caixa");
  const charts = catalog.chartAccounts.filter((c) => c.active);

  const applyDetail = useCallback((d: Detail) => {
    setDetail(d);
    setDrafts(draftsFrom(d.lines));
  }, []);

  useEffect(() => {
    if (!idParam) return;
    let alive = true;
    api(`/api/extratos?id=${Number(idParam)}`)
      .then((d) => alive && applyDetail(d))
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setBusy((b) => (b === "load" ? "" : b)));
    return () => {
      alive = false;
    };
  }, [idParam, applyDetail]);

  function pickFile(files: File[]) {
    setError("");
    const f = files[0];
    if (!f) return;
    const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
    if (!(ACCEPTED_EXTENSIONS as readonly string[]).includes(ext)) return setError("Formato não suportado. Envie PDF, XLS, XLSX, CSV, TXT ou OFX.");
    if (f.size > MAX_MB * 1024 * 1024) return setError(`Arquivo maior que ${MAX_MB} MB.`);
    if (f.size === 0) return setError("O arquivo está vazio.");
    setFile(f);
  }

  async function upload() {
    if (!file) return setError("Selecione o arquivo do extrato.");
    if (!accountId) return setError("Selecione a conta bancária do extrato.");
    setError("");
    setBusy("upload");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("financialAccountId", accountId);
      if (entityId) form.append("entityId", entityId);
      if (forceOcr) form.append("forceOcr", "true");
      const d: Detail = await apiForm("/api/extratos", form);
      applyDetail(d);
      router.replace(`/extratos?id=${d.import.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.data?.import) {
        applyDetail(e.data as unknown as Detail);
        router.replace(`/extratos?id=${(e.data as unknown as Detail).import.id}`);
      } else setError(e instanceof Error ? e.message : "Erro ao enviar.");
    } finally {
      setBusy("");
    }
  }

  async function retry(ocr: boolean) {
    if (!detail) return;
    setBusy("retry");
    setError("");
    try {
      applyDetail(await api(`/api/extratos?id=${detail.import.id}&action=retry`, { method: "PUT", body: JSON.stringify({ forceOcr: ocr }) }));
    } catch (e) {
      if (e instanceof ApiError && e.data?.import) applyDetail(e.data as unknown as Detail);
      setError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setBusy("");
    }
  }

  async function cancelImport() {
    if (!detail || !confirm("Cancelar esta importação? Nenhuma movimentação será lançada.")) return;
    setBusy("cancel");
    try {
      applyDetail(await api(`/api/extratos?id=${detail.import.id}&action=cancel`, { method: "PUT" }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setBusy("");
    }
  }

  async function confirmImport() {
    if (!detail) return;
    setBusy("confirm");
    setError("");
    try {
      const lines = Object.entries(drafts).map(([id, d]) => ({
        id: Number(id),
        action: d.include ? "importar" : "ignorar",
        description: d.description,
        type: d.type,
        operation: d.operation,
        chartAccountId: d.chartAccountId,
        confirmDuplicate: d.confirmDuplicate,
      }));
      const r = await api(`/api/extratos?id=${detail.import.id}&action=confirm`, { method: "PUT", body: JSON.stringify({ lines, entityId: entityId || detail.import.entityId || null }) });
      setResult(r.result);
      applyDetail(r);
      setShowConfirm(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao confirmar.");
      setShowConfirm(false);
    } finally {
      setBusy("");
    }
  }

  function update(id: number, patch: Partial<Draft>) {
    setDrafts((s) => {
      const cur = s[id];
      const next = { ...cur, ...patch };
      if (patch.type && patch.type !== cur.type) {
        // tipo mudou: operação e categoria precisam ser compatíveis
        next.operation = operationsFor(patch.type).includes(cur.operation as StatementOperation) ? cur.operation : patch.type === "entrada" ? "outros_creditos" : "outros_debitos";
        const ch = charts.find((c) => c.id === cur.chartAccountId);
        if (ch && ch.type !== (patch.type === "entrada" ? "receita" : "despesa")) next.chartAccountId = null;
      }
      return { ...s, [id]: next };
    });
  }

  function toggleInclude(line: StatementLine) {
    const d = drafts[line.id];
    if (!d) return;
    if (!d.include && line.status === "duplicada") {
      const ok = confirm(`POSSÍVEL DUPLICIDADE\n\n${line.duplicateReason ?? ""}\n\nDeseja importar esta movimentação mesmo assim?`);
      if (!ok) return;
      return update(line.id, { include: true, confirmDuplicate: true });
    }
    update(line.id, { include: !d.include, confirmDuplicate: !d.include ? d.confirmDuplicate : false });
  }

  function bulk(include: boolean) {
    setDrafts((s) => {
      const n = { ...s };
      for (const l of detail?.lines ?? []) {
        if (!n[l.id]) continue;
        if (include && l.status === "duplicada") continue; // duplicidades exigem decisão individual
        n[l.id] = { ...n[l.id], include, confirmDuplicate: include ? n[l.id].confirmDuplicate : false };
      }
      return n;
    });
  }

  function applyBulkChart() {
    const id = bulkChart ? Number(bulkChart) : null;
    const ch = charts.find((c) => c.id === id);
    setDrafts((s) => {
      const n = { ...s };
      for (const [k, d] of Object.entries(n)) {
        if (!d.include) continue;
        if (ch && ch.type !== (d.type === "entrada" ? "receita" : "despesa")) continue;
        n[Number(k)] = { ...d, chartAccountId: id };
      }
      return n;
    });
  }

  const stats = useMemo(() => {
    const ds = Object.values(drafts);
    const inc = ds.filter((d) => d.include);
    const lines = detail?.lines ?? [];
    const amount = (id: string) => lines.find((l) => l.id === Number(id))?.amountNum ?? 0;
    const sel = Object.entries(drafts).filter(([, d]) => d.include);
    return {
      selected: inc.length,
      ignored: ds.length - inc.length,
      duplicates: lines.filter((l) => l.status === "duplicada").length,
      review: lines.filter((l) => l.reviewNote && drafts[l.id]).length,
      inTotal: sel.filter(([, d]) => d.type === "entrada").reduce((a, [id]) => a + amount(id), 0),
      outTotal: sel.filter(([, d]) => d.type === "saida").reduce((a, [id]) => a + amount(id), 0),
    };
  }, [drafts, detail]);

  const status = detail?.import.status;
  const reviewing = status === "em_revisao";

  return (
    <AppShell>
      <PageHeader
        title="Importação de Extratos Bancários"
        subtitle="Envie o extrato, confira as movimentações identificadas e confirme o que deve entrar no fluxo de caixa"
        actions={
          <>
            <Link href="/extratos/historico"><Btn variant="outline"><History className="h-4 w-4" /> Histórico</Btn></Link>
            {detail && canImport && (
              <Btn variant="outline" onClick={() => { setDetail(null); setDrafts({}); setFile(null); setResult(null); setError(""); router.replace("/extratos"); }}>
                <FileUp className="h-4 w-4" /> Nova importação
              </Btn>
            )}
          </>
        }
      />

      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      {!detail && busy === "load" && <Empty message="Carregando importação…" />}

      {!detail && busy !== "load" && (
        canImport ? (
          <Card className="p-4 sm:p-5">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Field label="Conta bancária do extrato *">
                <select className={inputCls} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                  <option value="">Selecione…</option>
                  {bankAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.accountNumber ? ` · ${a.accountNumber}` : ""}</option>)}
                </select>
              </Field>
              <Field label="Entidade (opcional)">
                <select className={inputCls} value={entityId} onChange={(e) => setEntityId(e.target.value)}>
                  <option value="">—</option>
                  {catalog.entities.map((e) => <option key={e.id} value={e.id}>{e.shortName || e.name}</option>)}
                </select>
              </Field>
              <label className="flex items-end gap-2 pb-2 text-sm text-slate-700">
                <input type="checkbox" checked={forceOcr} onChange={(e) => setForceOcr(e.target.checked)} />
                PDF digitalizado (forçar OCR)
              </label>
            </div>
            <div className="mt-4">
              <FileDrop
                accept=".pdf,.xls,.xlsx,.csv,.txt,.ofx"
                onFiles={pickFile}
                disabled={busy === "upload"}
                label={file ? `Arquivo selecionado: ${file.name}` : "Clique para selecionar ou arraste o extrato aqui"}
                hint={`PDF, XLS, XLSX, CSV, TXT ou OFX · até ${MAX_MB} MB · macros e conteúdo ativo nunca são executados`}
              />
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              {busy === "upload" && <span className="flex items-center gap-2 text-sm text-slate-600"><Loader2 className="h-4 w-4 animate-spin" /> Lendo o arquivo… PDFs digitalizados (OCR) podem levar alguns minutos.</span>}
              <Btn onClick={upload} disabled={!file || !accountId || busy === "upload"}><FileUp className="h-4 w-4" /> Processar arquivo</Btn>
            </div>
            <p className="mt-3 text-xs text-slate-500">Nada é lançado automaticamente: após a leitura você revisa cada movimentação antes de confirmar.</p>
          </Card>
        ) : (
          <Empty message="Seu perfil não permite importar extratos. Consulte o Histórico de Importações." />
        )
      )}

      {detail && (
        <>
          <Card className="mb-4 p-4">
            <ImportHeader info={detail.import} />
            {detail.import.warnings.length > 0 && (
              <div className="mt-3 space-y-2">
                {detail.import.warnings.map((w, i) => <Alert key={i} tone="amber">{w}</Alert>)}
              </div>
            )}
            {status === "erro" && (
              <div className="mt-3 space-y-2">
                <Alert>Erro de leitura: {detail.import.errorMessage}</Alert>
                {canImport && (
                  <div className="flex flex-wrap gap-2">
                    <Btn variant="outline" onClick={() => retry(false)} disabled={!!busy}><RefreshCw className={`h-4 w-4 ${busy === "retry" ? "animate-spin" : ""}`} /> Tentar novamente</Btn>
                    {detail.import.fileFormat === "pdf" && <Btn variant="outline" onClick={() => retry(true)} disabled={!!busy}>Tentar com OCR</Btn>}
                    <Btn variant="ghost" onClick={cancelImport} disabled={!!busy}>Cancelar importação</Btn>
                  </div>
                )}
              </div>
            )}
          </Card>

          {result && (
            <div className="mb-4">
              <Alert tone={result.lateDuplicates.length ? "amber" : "green"}>
                Importação concluída: {result.imported} movimentação(ões) lançada(s) no fluxo de caixa com origem “Importação de extrato bancário”.
                {result.lateDuplicates.length > 0 && ` ${result.lateDuplicates.length} linha(s) foram identificadas como duplicadas durante a confirmação e NÃO foram lançadas.`}
                {" "}<Link className="font-semibold underline" href="/lancamentos">Ver lançamentos</Link>
              </Alert>
            </div>
          )}

          {reviewing ? (
            <>
              <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
                <Stat label="Identificadas" value={String(detail.lines.length)} tone="navy" />
                <Stat label="Para importar" value={String(stats.selected)} tone="green" sub={`${brl(stats.inTotal)} entradas · ${brl(stats.outTotal)} saídas`} />
                <Stat label="Possíveis duplicidades" value={String(stats.duplicates)} tone="red" sub="desmarcadas por padrão" />
                <Stat label="Ignoradas" value={String(stats.ignored)} tone="gold" />
                <Stat label="Conferir tipo" value={String(stats.review)} tone="purple" sub="tipo inferido" />
              </div>

              <Card className="p-4">
                <div className="mb-3 flex flex-wrap items-end gap-2">
                  <Btn variant="outline" onClick={() => bulk(true)}><CheckCheck className="h-4 w-4" /> Marcar todas (exceto duplicadas)</Btn>
                  <Btn variant="outline" onClick={() => bulk(false)}>Desmarcar todas</Btn>
                  <div className="flex items-end gap-2">
                    <Field label="Categoria para as marcadas">
                      <select className={inputCls} value={bulkChart} onChange={(e) => setBulkChart(e.target.value)}>
                        <option value="">Sem categoria</option>
                        {charts.map((c) => <option key={c.id} value={c.id}>{c.type === "receita" ? "↑" : "↓"} {c.code ? `${c.code} ` : ""}{c.name}</option>)}
                      </select>
                    </Field>
                    <Btn variant="outline" onClick={applyBulkChart}>Aplicar</Btn>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full border-collapse bg-white">
                    <thead>
                      <tr>
                        {["Importar", "Data", "Descrição", "Tipo", "Operação", "Valor", "Categoria sugerida", "Situação"].map((h) => (
                          <th key={h} className="whitespace-nowrap bg-[#1b2547] px-2 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-white">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {detail.lines.map((l) => {
                        const d = drafts[l.id];
                        if (!d) return null;
                        const chartOpts = charts.filter((c) => c.type === (d.type === "entrada" ? "receita" : "despesa"));
                        return (
                          <tr key={l.id} className={`border-t border-slate-100 align-top ${!d.include ? "bg-slate-50 text-slate-400" : ""} ${l.status === "duplicada" ? "bg-red-50/60" : ""}`}>
                            <td className="px-2 py-2 text-center">
                              <input type="checkbox" className="h-4 w-4" checked={d.include} onChange={() => toggleInclude(l)} aria-label="Importar movimentação" />
                            </td>
                            <td className="whitespace-nowrap px-2 py-2 text-sm">{fmtDate(l.date)}</td>
                            <td className="min-w-[220px] px-2 py-2">
                              <input className={`${inputCls} py-1.5`} value={d.description} maxLength={500} onChange={(e) => update(l.id, { description: e.target.value })} disabled={!d.include} />
                              {(l.counterpart || l.bankTransactionId) && (
                                <p className="mt-0.5 text-[11px] text-slate-500">{l.counterpart ? `${l.type === "entrada" ? "Pagador" : "Favorecido"}: ${l.counterpart}` : ""}{l.bankTransactionId ? ` · ID ${l.bankTransactionId}` : ""}</p>
                              )}
                            </td>
                            <td className="px-2 py-2">
                              <select className={`${inputCls} py-1.5`} value={d.type} onChange={(e) => update(l.id, { type: e.target.value as Draft["type"] })} disabled={!d.include}>
                                <option value="entrada">Entrada</option>
                                <option value="saida">Saída</option>
                              </select>
                            </td>
                            <td className="px-2 py-2">
                              <select className={`${inputCls} py-1.5`} value={d.operation} onChange={(e) => update(l.id, { operation: e.target.value })} disabled={!d.include}>
                                {operationsFor(d.type).map((op) => <option key={op} value={op}>{STATEMENT_OPERATIONS[op].label}</option>)}
                              </select>
                            </td>
                            <td className={`whitespace-nowrap px-2 py-2 text-right text-sm font-bold ${d.type === "entrada" ? "text-emerald-700" : "text-red-700"}`}>
                              {d.type === "entrada" ? "+" : "−"}{brl(l.amountNum)}
                              {l.balanceNum !== null && <p className="text-[11px] font-normal text-slate-500">saldo {brl(l.balanceNum)}</p>}
                            </td>
                            <td className="min-w-[180px] px-2 py-2">
                              <select className={`${inputCls} py-1.5`} value={d.chartAccountId ?? ""} onChange={(e) => update(l.id, { chartAccountId: e.target.value ? Number(e.target.value) : null })} disabled={!d.include}>
                                <option value="">Sem categoria</option>
                                {chartOpts.map((c) => <option key={c.id} value={c.id}>{c.code ? `${c.code} ` : ""}{c.name}</option>)}
                              </select>
                              {d.chartAccountId && d.chartAccountId === l.suggestedChartAccountId && <p className="mt-0.5 text-[11px] text-[#7a5f10]">sugestão automática</p>}
                            </td>
                            <td className="min-w-[160px] px-2 py-2 text-sm">
                              <LineStatusBadge status={l.status} reason={l.duplicateReason} />
                              {!d.include && l.status !== "duplicada" && <span className="ml-1"><Badge tone="slate">ignorar</Badge></span>}
                              {d.confirmDuplicate && <span className="ml-1"><Badge tone="amber">importar mesmo assim</Badge></span>}
                              {l.duplicateReason && <p className="mt-1 text-[11px] text-red-700">{l.duplicateReason}</p>}
                              {l.reviewNote && <p className="mt-1 text-[11px] text-violet-700">{l.reviewNote}</p>}
                              {l.operation === "saque" && <p className="mt-1 text-[11px] text-slate-500">Se o saque foi para o caixa físico, prefira ignorar e registrar como transferência entre contas.</p>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {canImport && (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex gap-2">
                      <Btn variant="ghost" onClick={cancelImport} disabled={!!busy}><XCircle className="h-4 w-4" /> Cancelar importação</Btn>
                      <Btn variant="ghost" onClick={() => retry(false)} disabled={!!busy}><RefreshCw className="h-4 w-4" /> Reprocessar arquivo</Btn>
                    </div>
                    <Btn variant="success" onClick={() => setShowConfirm(true)} disabled={!!busy || stats.selected === 0}>
                      <CheckCheck className="h-4 w-4" /> Confirmar importação ({stats.selected})
                    </Btn>
                  </div>
                )}
              </Card>
            </>
          ) : (
            detail.lines.length > 0 && (
              <Card className="p-4">
                <div className="mb-3 flex flex-wrap gap-2 text-sm">
                  <Badge tone="slate">Identificadas: {detail.import.totalDetected}</Badge>
                  <Badge tone="green">Importadas: {detail.import.totalImported}</Badge>
                  <Badge tone="gold">Ignoradas: {detail.import.totalIgnored}</Badge>
                  <Badge tone="red">Duplicadas: {detail.import.totalDuplicates}</Badge>
                </div>
                <ReadonlyLines lines={detail.lines} />
              </Card>
            )
          )}
        </>
      )}

      {showConfirm && detail && (
        <Modal title="Confirmar importação" onClose={() => setShowConfirm(false)}>
          <div className="space-y-3 text-sm">
            <p>As movimentações marcadas serão lançadas no fluxo de caixa da conta <strong>{detail.import.accountName}</strong>, com origem <strong>IMPORTAÇÃO DE EXTRATO BANCÁRIO</strong> e vínculo ao arquivo original.</p>
            <ul className="list-inside list-disc text-slate-700">
              <li>{stats.selected} movimentação(ões) serão importadas ({brl(stats.inTotal)} em entradas e {brl(stats.outTotal)} em saídas).</li>
              <li>{stats.ignored} serão ignoradas.</li>
              {Object.values(drafts).some((d) => d.confirmDuplicate) && <li className="text-red-700">Você confirmou {Object.values(drafts).filter((d) => d.confirmDuplicate).length} possível(is) duplicidade(s).</li>}
            </ul>
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setShowConfirm(false)}>Voltar</Btn>
              <Btn variant="success" onClick={confirmImport} disabled={busy === "confirm"}>{busy === "confirm" ? "Importando…" : "Confirmar e lançar"}</Btn>
            </div>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <ImportPage />
    </Suspense>
  );
}
