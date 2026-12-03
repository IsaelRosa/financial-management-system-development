import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import path from "node:path";

/**
 * Armazenamento privado de arquivos (extratos e comprovantes).
 * Fica FORA de /public: o acesso é feito apenas por rotas autenticadas que validam permissão.
 */
export function storageRoot(): string {
  return path.resolve(process.env.STORAGE_DIR ?? path.join(process.cwd(), "storage"));
}

export function sha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

/** Grava o arquivo com nome aleatório (o nome original nunca vira caminho). Retorna o caminho relativo. */
export async function storeFile(area: "extratos" | "comprovantes", buf: Buffer, ext: string): Promise<string> {
  const now = new Date();
  const rel = path.posix.join(area, String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, "0"), `${randomBytes(16).toString("hex")}.${ext.replace(/[^a-z0-9]/gi, "").toLowerCase()}`);
  const abs = resolveStored(rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, buf, { flag: "wx", mode: 0o600 });
  return rel;
}

/** Resolve um caminho relativo garantindo que permanece dentro da raiz (anti path traversal). */
export function resolveStored(rel: string): string {
  const root = storageRoot();
  const abs = path.resolve(root, rel);
  if (!abs.startsWith(root + path.sep)) throw new Error("Caminho de arquivo inválido.");
  return abs;
}

export async function readStored(rel: string): Promise<Buffer> {
  return readFile(resolveStored(rel));
}

export async function removeStored(rel: string): Promise<void> {
  await unlink(resolveStored(rel)).catch(() => {});
}

/** Nome exibível e seguro para Content-Disposition. */
export function safeDisplayName(name: string): string {
  const base = path.basename(String(name || "arquivo")).replace(/[\u0000-\u001f"\\/<>:|?*]+/g, "_").trim();
  return (base || "arquivo").slice(0, 200);
}

export function contentDisposition(name: string): string {
  const safe = safeDisplayName(name);
  const ascii = safe.normalize("NFD").replace(/[^\x20-\x7e]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

/** Comprovantes aceitos no caixa: PDF e imagens, validados pelo conteúdo. */
export function detectReceiptType(buf: Buffer): { mime: string; ext: string } | null {
  const b = buf;
  if (b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return { mime: "application/pdf", ext: "pdf" };
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: "image/png", ext: "png" };
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return { mime: "image/webp", ext: "webp" };
  return null;
}

export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
