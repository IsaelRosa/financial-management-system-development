"use client";

import { Badge, Card, Empty, Stat } from "@/components/ui";
import { brl, fmtDate, fmtDateTime } from "@/lib/format";
import { Lock, LockOpen, Paperclip, RotateCcw, Upload } from "lucide-react";

export type CashMovementView = {
  id: number;
  kind: "lancamento" | "ajuste";
  type: "entrada" | "saida";
  operation: string;
  operationLabel: string;
  description: string;
  amountNum: number;
  isCash: boolean;
  methodName: string;
  chartName: string | null;
  accountName: string;
  notes: string | null;
  createdAt: string;
  createdByName: string;
  afterClosing: boolean;
  justification: string | null;
  adjustsMovementId: number | null;
  adjustedBy: number[];
  transactionId: number | null;
  attachments: { id: number; fileName: string; url: string }[];
  canAttach: boolean;
};

export type CashSummaryView = { opening: number; totalIn: number; totalOut: number; cashIn: number; cashOut: number; otherIn: number; otherOut: number; expected: number; count: number };

export type CashSessionView = {
  session: {
    id: number;
    financialAccountId: number;
    accountName: string;
    businessDate: string;
    status: "aberto" | "fechado";
    openedAt: string;
    openedByName: string;
    openingNotes: string | null;
    closedAt: string | null;
    closedByName: string | null;
    version: number;
    isToday: boolean;
    openingBalance?: number;
    systemBalanceAtOpening?: number | null;
    countedValue?: number | null;
    difference?: number | null;
    closingNotes?: string | null;
    differenceJustification?: string | null;
  };
  summary: CashSummaryView | null;
  ownSummary: { count: number; totalIn: number; totalOut: number };
  adjustmentsAfterClosing: { id: number; type: string; amount: number; description: string; justification: string | null; createdAt: string; createdByName: string }[];
  byUser: { userId: number; name: string; count: number; totalIn: number; totalOut: number; lastAt: string | null }[];
  movements: CashMovementView[];
};

export function CashStatusBanner({ status, date, account }: { status: "aberto" | "fechado" | null; date?: string; account?: string }) {
  if (!status)
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-slate-300 bg-slate-100 px-4 py-3">
        <Lock className="h-7 w-7 text-slate-500" />
        <div>
          <p className="text-lg font-extrabold tracking-wide text-slate-700">NENHUM CAIXA ABERTO</p>
          <p className="text-xs text-slate-500">{account ?? ""} · Aguardando abertura pelo administrador</p>
        </div>
      </div>
    );
  const open = status === "aberto";
  return (
    <div className={`flex items-center gap-3 rounded-2xl border px-4 py-3 ${open ? "border-emerald-300 bg-emerald-50" : "border-red-300 bg-red-50"}`}>
      {open ? <LockOpen className="h-7 w-7 text-emerald-600" /> : <Lock className="h-7 w-7 text-red-600" />}
      <div>
        <p className={`text-lg font-extrabold tracking-wide ${open ? "text-emerald-700" : "text-red-700"}`}>CAIXA {open ? "ABERTO" : "FECHADO"}</p>
        <p className="text-xs text-slate-600">{account} · {date ? fmtDate(date) : ""}</p>
      </div>
    </div>
  );
}

export function CashStatusBadge({ status }: { status: string }) {
  return status === "aberto" ? <Badge tone="green">ABERTO</Badge> : <Badge tone="red">FECHADO</Badge>;
}

export function DifferenceBadge({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) return <span className="text-xs text-slate-400">—</span>;
  if (Math.abs(value) < 0.01) return <Badge tone="green">Sem diferença</Badge>;
  return <Badge tone={value < 0 ? "red" : "amber"}>{value < 0 ? "Falta" : "Sobra"} {brl(Math.abs(value))}</Badge>;
}

export function CashSummaryStats({ summary }: { summary: CashSummaryView }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <Stat label="Saldo inicial" value={summary.opening} tone="navy" />
      <Stat label="Total de entradas" value={summary.totalIn} tone="green" sub={`Dinheiro ${brl(summary.cashIn)} · outras ${brl(summary.otherIn)}`} />
      <Stat label="Total de saídas" value={summary.totalOut} tone="red" sub={`Dinheiro ${brl(summary.cashOut)} · outras ${brl(summary.otherOut)}`} />
      <Stat label="Saldo esperado em dinheiro" value={summary.expected} tone="gold" sub="Inicial + entradas − saídas (espécie)" />
      <Stat label="Movimentações" value={String(summary.count)} tone="blue" />
    </div>
  );
}

export function MovementsTable({
  movements,
  showUser,
  onAdjust,
  onAttach,
}: {
  movements: CashMovementView[];
  showUser: boolean;
  onAdjust?: (m: CashMovementView) => void;
  onAttach?: (m: CashMovementView) => void;
}) {
  if (!movements.length) return <Empty message="Nenhuma movimentação registrada." />;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="w-full border-collapse bg-white">
        <thead>
          <tr>
            {["Horário", "Tipo", "Categoria", "Descrição", "Forma", "Valor", ...(showUser ? ["Usuário"] : []), "Comprovantes", ""].map((h, i) => (
              <th key={i} className="whitespace-nowrap bg-[#1b2547] px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-white">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {movements.map((m) => (
            <tr key={m.id} className={`border-t border-slate-100 align-top ${m.kind === "ajuste" ? "bg-amber-50/60" : ""}`}>
              <td className="whitespace-nowrap px-3 py-2 text-sm">{new Date(m.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}<p className="text-[11px] text-slate-400">#{m.id}</p></td>
              <td className="px-3 py-2 text-sm">
                <Badge tone={m.type === "entrada" ? "green" : "red"}>{m.type === "entrada" ? "Entrada" : "Saída"}</Badge>
                {m.kind === "ajuste" && <p className="mt-1"><Badge tone="amber">{m.afterClosing ? "Ajuste pós-fechamento" : "Ajuste"}</Badge></p>}
              </td>
              <td className="px-3 py-2 text-sm">{m.operationLabel}{m.chartName && <p className="text-[11px] text-slate-500">{m.chartName}</p>}</td>
              <td className="max-w-xs px-3 py-2 text-sm">
                {m.description}
                {m.adjustsMovementId && <p className="text-[11px] text-amber-700">Ref. movimentação #{m.adjustsMovementId}</p>}
                {m.justification && <p className="text-[11px] text-amber-700">Justificativa: {m.justification}</p>}
                {m.adjustedBy.length > 0 && <p className="text-[11px] text-slate-500">Ajustada por #{m.adjustedBy.join(", #")}</p>}
                {m.notes && <p className="text-[11px] text-slate-500">{m.notes}</p>}
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-sm">{m.methodName}{!m.isCash && <p className="text-[11px] text-slate-500">{m.accountName}</p>}</td>
              <td className={`whitespace-nowrap px-3 py-2 text-right text-sm font-bold ${m.type === "entrada" ? "text-emerald-700" : "text-red-700"}`}>{m.type === "entrada" ? "+" : "−"}{brl(m.amountNum)}</td>
              {showUser && <td className="whitespace-nowrap px-3 py-2 text-sm">{m.createdByName}</td>}
              <td className="px-3 py-2 text-sm">
                {m.attachments.map((a) => (
                  <a key={a.id} href={a.url} target="_blank" rel="noreferrer" className="mr-1 inline-flex items-center gap-0.5 text-xs text-sky-700 hover:underline" title={a.fileName}>
                    <Paperclip className="h-3.5 w-3.5" />{a.fileName.slice(0, 14)}
                  </a>
                ))}
                {!m.attachments.length && <span className="text-xs text-slate-400">—</span>}
              </td>
              <td className="whitespace-nowrap px-3 py-2">
                <div className="flex gap-1">
                  {onAttach && m.canAttach && (
                    <button onClick={() => onAttach(m)} className="rounded p-1.5 text-slate-600 hover:bg-slate-200" title="Anexar comprovante"><Upload className="h-4 w-4" /></button>
                  )}
                  {onAdjust && m.kind === "lancamento" && (
                    <button onClick={() => onAdjust(m)} className="rounded p-1.5 text-amber-700 hover:bg-amber-100" title="Ajuste / estorno (administrador)"><RotateCcw className="h-4 w-4" /></button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ClosingInfo({ view }: { view: CashSessionView }) {
  const s = view.session;
  if (s.status !== "fechado") return null;
  return (
    <Card className="border-red-200 p-4">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-bold text-red-700"><Lock className="h-4 w-4" /> Fechamento (imutável)</h3>
      <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
        <div><p className="text-xs uppercase text-slate-500">Saldo esperado</p><p className="font-bold">{brl(view.summary?.expected ?? 0)}</p></div>
        <div><p className="text-xs uppercase text-slate-500">Valor contado</p><p className="font-bold">{s.countedValue === null || s.countedValue === undefined ? "—" : brl(s.countedValue)}</p></div>
        <div><p className="text-xs uppercase text-slate-500">Diferença</p><DifferenceBadge value={s.difference} /></div>
        <div><p className="text-xs uppercase text-slate-500">Fechado por</p><p className="font-semibold">{s.closedByName ?? "—"}</p><p className="text-xs text-slate-500">{fmtDateTime(s.closedAt)}</p></div>
      </div>
      {s.differenceJustification && <p className="mt-2 text-sm"><strong>Justificativa:</strong> {s.differenceJustification}</p>}
      {s.closingNotes && <p className="mt-1 text-sm"><strong>Observações:</strong> {s.closingNotes}</p>}
      {view.adjustmentsAfterClosing.length > 0 && (
        <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm">
          <p className="font-semibold text-amber-800">Ajustes posteriores ao fechamento ({view.adjustmentsAfterClosing.length}) — registrados sem alterar o fechamento original:</p>
          <ul className="mt-1 list-inside list-disc text-amber-900">
            {view.adjustmentsAfterClosing.map((a) => (
              <li key={a.id}>#{a.id} · {a.type === "entrada" ? "+" : "−"}{brl(a.amount)} · {a.description} · {a.createdByName} em {fmtDateTime(a.createdAt)} · “{a.justification}”</li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
