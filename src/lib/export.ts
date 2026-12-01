"use client";

import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { brl } from "./format";

export function exportExcel(filename: string, sheets: { name: string; rows: Record<string, unknown>[] }[]) {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.json_to_sheet(s.rows.length ? s.rows : [{ Mensagem: "Sem dados" }]);
    ws["!cols"] = Object.keys(s.rows[0] ?? { a: 1 }).map(() => ({ wch: 22 }));
    XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
  }
  XLSX.writeFile(wb, filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`);
}

type PdfSection = {
  title: string;
  head: string[];
  body: (string | number)[][];
  foot?: (string | number)[][];
};

export function exportPDF(opts: {
  filename: string;
  title: string;
  subtitle?: string;
  meta?: string[];
  sections: PdfSection[];
}) {
  const doc = new jsPDF();
  const pageW = doc.internal.pageSize.getWidth();

  // header
  doc.setFillColor(27, 37, 71);
  doc.rect(0, 0, pageW, 30, "F");
  doc.setTextColor(201, 162, 39);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("INSTITUTO MATER EUCHARISTICA", 14, 12);
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text("Colégio Gratia Plena  ·  Gestão Financeira", 14, 19);
  doc.setFontSize(8);
  doc.setTextColor(200, 210, 230);
  doc.text(`Emitido em ${new Date().toLocaleString("pt-BR")}`, 14, 25);

  let y = 38;
  doc.setTextColor(27, 37, 71);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(opts.title, 14, y);
  y += 6;
  if (opts.subtitle) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(80, 90, 120);
    doc.text(opts.subtitle, 14, y);
    y += 6;
  }
  if (opts.meta?.length) {
    doc.setFontSize(9);
    doc.setTextColor(60, 65, 85);
    for (const m of opts.meta) {
      doc.text(`• ${m}`, 14, y);
      y += 5;
    }
    y += 2;
  }

  for (const sec of opts.sections) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(27, 37, 71);
    if (y > 260) {
      doc.addPage();
      y = 20;
    }
    doc.text(sec.title, 14, y);
    y += 2;
    autoTable(doc, {
      startY: y + 2,
      head: [sec.head],
      body: sec.body,
      foot: sec.foot,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [27, 37, 71], textColor: [255, 255, 255] },
      footStyles: { fillColor: [243, 233, 200], textColor: [27, 37, 71], fontStyle: "bold" },
      margin: { left: 14, right: 14 },
    });
    // @ts-expect-error autotable
    y = doc.lastAutoTable.finalY + 10;
  }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(7);
    doc.setTextColor(140, 150, 175);
    doc.text(`Instituto Mater Eucharistica · página ${i} de ${pages}`, 14, 292);
  }
  doc.save(opts.filename.endsWith(".pdf") ? opts.filename : `${opts.filename}.pdf`);
}

export { brl };
