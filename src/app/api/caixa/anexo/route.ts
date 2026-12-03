import { eq } from "drizzle-orm";
import { db } from "@/db";
import { cashMovementAttachments, cashMovements } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { contentDisposition, readStored } from "@/lib/storage";

export const dynamic = "force-dynamic";

/** Download de comprovante: administrador/consulta (visão total), autor da movimentação ou quem enviou o arquivo. */
export async function GET(req: Request) {
  const me = await getSessionUser();
  if (!me) return Response.json({ error: "Não autenticado" }, { status: 401 });
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!id) return Response.json({ error: "ID inválido" }, { status: 400 });
  const [att] = await db.select().from(cashMovementAttachments).where(eq(cashMovementAttachments.id, id)).limit(1);
  if (!att) return Response.json({ error: "Comprovante não encontrado." }, { status: 404 });
  const [mov] = await db.select({ createdBy: cashMovements.createdBy }).from(cashMovements).where(eq(cashMovements.id, att.movementId)).limit(1);
  const allowed = can(me, "cash.view_all") || att.uploadedBy === me.id || mov?.createdBy === me.id;
  if (!allowed) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const buf = await readStored(att.storedPath).catch(() => null);
  if (!buf) return Response.json({ error: "Arquivo não encontrado no armazenamento." }, { status: 410 });
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": att.mimeType,
      "Content-Disposition": contentDisposition(att.fileName).replace(/^attachment/, att.mimeType.startsWith("image/") ? "inline" : "attachment"),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox",
      "Cache-Control": "private, no-store",
    },
  });
}
