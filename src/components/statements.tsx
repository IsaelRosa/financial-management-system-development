"use client";

import { Badge } from "@/components/ui";
import { IMPORT_STATUS_LABELS, LINE_STATUS_LABELS, operationLabel } from "@/lib/statements/operations";
import { brl, fmtDate, fmtDateTime } from "@/lib/format";
import { AlertTriangle, CheckCircle2, Copy, FileWarning, Loader2, XCircle } from "lucide-react";

export type ImportInfo = {
  id: number;
  fileName: string;
  fileFormat: string;
  fileSize: number;
  status: string;
  parseMethod: string | null;
  errorMessage: string | null;
  warnings: string[];
  attempts: number;
  detectedBank: string | null;
  detectedAgency: string | null;
  detectedAccount: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  totalDetected: number;
  totalImported: number;
  totalIgnored: number;
  totalDuplicates: number;
  createdAt: string;
  createdByName: string;
  confirmedAt: string | null;
  confirmedByName: string | null;
  accountName: string;
  financialAccountId: number;
  entityId: number | null;
  fileUrl?: string;
};

export type StatementLine = {
  id: number;
  lineNumber: number;
  date: string;
  description: string;
  type: "entrada" | "saida";
  operation: string;
  amountNum: number;
  balanceNum: number | null;
  counterpart: string | null;
  bankTransactionId: string | null;
  suggestedChartAccountId: number | null;
  chartAccountId: number | null;
  status: "pendente" | "importada" | "ignorada" | "duplicada";
  duplicateReason: string | null;
  duplicateOfTransactionId: number | null;
  reviewNote: string | null;
  transactionId: number | null;
};

const ICONS: Record<string, typeof CheckCircle2> = {
  concluida: CheckCircle2,
  concluida_inconsistencias: AlertTriangle,
  erro: XCircle,
  processando: Loader2,
  em_revisao: FileWarning,
};

export function ImportStatusBadge({ status }: { status: string }) {
  const s = IMPORT_STATUS_LABELS[status] ?? { label: status, tone: "slate" };
  const Icon = ICONS[status];
  return (
    <Badge tone={s.tone}>
      {Icon && <Icon className={`mr-1 h-3.5 w-3.5 ${status === "processando" ? "animate-spin" : ""}`} />}
      {s.label}
    </Badge>
  );
}

export function LineStatusBadge({ status, reason }: { status: string; reason?: string | null }) {
  const s = LINE_STATUS_LABELS[status] ?? { label: status, tone: "slate" };
  return (
    <span title={reason ?? undefined}>
      <Badge tone={s.tone}>
        {status === "duplicada" && <Copy className="mr-1 h-3.5 w-3.5" />}
        {s.label}
      </Badge>
    </span>
  );
}

const METHOD: Record<string, string> = { pdf_texto: "PDF (texto)", pdf_ocr: "PDF digitalizado (OCR)", planilha: "Planilha", csv: "CSV", texto: "Texto", ofx: "OFX" };

export function ImportHeader({ info }: { info: ImportInfo }) {
  return (
    <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
      <div>
        <p className="text-xs font-semibold uppercase text-slate-500">Arquivo</p>
        <p className="break-all font-semibold text-slate-800">{info.fileName}</p>
        <p className="text-xs text-slate-500">
          {info.fileFormat.toUpperCase()} · {(info.fileSize / 1024).toFixed(0)} KB{info.parseMethod ? ` · ${METHOD[info.parseMethod] ?? info.parseMethod}` : ""}
          {info.fileUrl && (
            <>
              {" · "}
              <a className="font-semibold text-sky-700 hover:underline" href={info.fileUrl}>baixar original</a>
            </>
          )}
        </p>
      </div>
      <div>
        <p className="text-xs font-semibold uppercase text-slate-500">Conta no sistema</p>
        <p className="font-semibold text-slate-800">{info.accountName}</p>
        <p className="text-xs text-slate-500">
          No arquivo: {[info.detectedBank, info.detectedAgency && `Ag. ${info.detectedAgency}`, info.detectedAccount && `Conta ${info.detectedAccount}`].filter(Boolean).join(" · ") || "não identificada"}
        </p>
      </div>
      <div>
        <p className="text-xs font-semibold uppercase text-slate-500">Período</p>
        <p className="font-semibold text-slate-800">{info.periodStart ? `${fmtDate(info.periodStart)} a ${fmtDate(info.periodEnd)}` : "—"}</p>
        <p className="text-xs text-slate-500">Enviado por {info.createdByName} em {fmtDateTime(info.createdAt)}</p>
      </div>
      <div>
        <p className="text-xs font-semibold uppercase text-slate-500">Situação</p>
        <ImportStatusBadge status={info.status} />
        {info.confirmedAt && <p className="mt-1 text-xs text-slate-500">Confirmado por {info.confirmedByName} em {fmtDateTime(info.confirmedAt)}</p>}
      </div>
    </div>
  );
}

export function ReadonlyLines({ lines }: { lines: StatementLine[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="w-full border-collapse bg-white">
        <thead>
          <tr>
            {["Data", "Descrição", "Tipo", "Operação", "Valor", "Situação", "Lançamento"].map((h) => (
              <th key={h} className="whitespace-nowrap bg-[#1b2547] px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-white">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className={`border-t border-slate-100 ${l.status === "duplicada" ? "bg-red-50/50" : ""}`}>
              <td className="whitespace-nowrap px-3 py-2 text-sm">{fmtDate(l.date)}</td>
              <td className="px-3 py-2 text-sm">
                <p className="max-w-md">{l.description}</p>
                {l.duplicateReason && <p className="text-xs text-red-700">{l.duplicateReason}</p>}
              </td>
              <td className="px-3 py-2 text-sm"><Badge tone={l.type === "entrada" ? "green" : "red"}>{l.type === "entrada" ? "Entrada" : "Saída"}</Badge></td>
              <td className="whitespace-nowrap px-3 py-2 text-sm">{operationLabel(l.operation)}</td>
              <td className={`whitespace-nowrap px-3 py-2 text-right text-sm font-bold ${l.type === "entrada" ? "text-emerald-700" : "text-red-700"}`}>{brl(l.amountNum)}</td>
              <td className="px-3 py-2 text-sm"><LineStatusBadge status={l.status} reason={l.duplicateReason} /></td>
              <td className="px-3 py-2 text-sm">{l.transactionId ? `#${l.transactionId}` : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
