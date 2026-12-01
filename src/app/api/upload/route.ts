import { getSessionUser, canWrite } from "@/lib/auth";
import { writeFile, mkdir } from "fs/promises";
import path from "path";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const me = await getSessionUser();
  if (!me || !canWrite(me.role)) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const form = await req.formData();
  const file = form.get("file") as File | null;
  if (!file) return Response.json({ error: "Nenhum arquivo enviado." }, { status: 400 });
  const allowed = ["application/pdf", "image/png", "image/jpeg", "image/jpg", "image/webp"];
  if (!allowed.includes(file.type)) return Response.json({ error: "Apenas PDF ou imagens (PNG/JPG/WebP)." }, { status: 400 });
  if (file.size > 8 * 1024 * 1024) return Response.json({ error: "Arquivo maior que 8MB." }, { status: 400 });
  const buf = Buffer.from(await file.arrayBuffer());
  const dir = path.join(process.cwd(), "public", "uploads");
  await mkdir(dir, { recursive: true });
  const safe = file.name.replace(/[^a-zA-Z0-9.\-_]/g, "_");
  const name = `${Date.now()}-${safe}`;
  await writeFile(path.join(dir, name), buf);
  return Response.json({ url: `/uploads/${name}` });
}
