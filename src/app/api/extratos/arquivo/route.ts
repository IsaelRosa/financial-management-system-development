import { eq } from "drizzle-orm";
import { db } from "@/db";
import { bankStatementImports } from "@/db/schema";
import { audit, requirePermission } from "@/lib/auth";
import { contentDisposition, readStored } from "@/lib/storage";

export const dynamic = "force-dynamic";

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  ofx: "application/x-ofx",
};

/** Download do arquivo original do extrato (rastreabilidade). Sempre como anexo, nunca renderizado inline. */
export async function GET(req: Request) {
  const me = await requirePermission("statement.view");
  if (me instanceof Response) return me;
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!id) return Response.json({ error: "ID inválido" }, { status: 400 });
  const [imp] = await db.select().from(bankStatementImports).where(eq(bankStatementImports.id, id)).limit(1);
  if (!imp) return Response.json({ error: "Importação não encontrada." }, { status: 404 });
  const buf = await readStored(imp.storedPath).catch(() => null);
  if (!buf) return Response.json({ error: "Arquivo original não encontrado no armazenamento." }, { status: 410 });
  await audit(me.id, "statement_file_download", "bank_statement_imports", id);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": MIME[imp.fileFormat] ?? "application/octet-stream",
      "Content-Disposition": contentDisposition(imp.fileName),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "private, no-store",
    },
  });
}
