import { db } from "@/db";
import { auditLogs, users } from "@/db/schema";
import { and, desc, eq, gte, like, lte, type SQL } from "drizzle-orm";
import { getSessionUser, isAdmin } from "@/lib/auth";
import { endOfBusinessDay, isISODate, startOfBusinessDay } from "@/lib/server-time";

export const dynamic = "force-dynamic";

/** Trilha de auditoria (somente leitura; registros são imutáveis no banco). Filtros opcionais. */
export async function GET(req: Request) {
  const me = await getSessionUser();
  if (!me || !isAdmin(me.role)) return Response.json({ error: "Apenas administradores." }, { status: 403 });
  const url = new URL(req.url);
  const conds: SQL[] = [];
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (isISODate(from)) conds.push(gte(auditLogs.createdAt, startOfBusinessDay(from)));
  if (isISODate(to)) conds.push(lte(auditLogs.createdAt, endOfBusinessDay(to)));
  if (url.searchParams.get("userId")) conds.push(eq(auditLogs.userId, Number(url.searchParams.get("userId"))));
  if (url.searchParams.get("table")) conds.push(eq(auditLogs.tableName, String(url.searchParams.get("table"))));
  if (url.searchParams.get("action")) conds.push(like(auditLogs.action, `${String(url.searchParams.get("action")).replace(/[%_]/g, "")}%`));
  const limit = Math.min(Number(url.searchParams.get("limit") ?? 300) || 300, 2000);
  const logs = await db.select().from(auditLogs).where(conds.length ? and(...conds) : undefined).orderBy(desc(auditLogs.createdAt), desc(auditLogs.id)).limit(limit);
  const us = await db.select({ id: users.id, name: users.name }).from(users);
  const uMap = new Map(us.map((u) => [u.id, u]));
  return Response.json({
    logs: logs.map((l) => ({ ...l, userName: l.userId ? uMap.get(l.userId)?.name ?? `#${l.userId}` : "sistema" })),
  });
}
