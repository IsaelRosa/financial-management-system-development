import { db } from "@/db";
import { auditLogs, users } from "@/db/schema";
import { desc } from "drizzle-orm";
import { getSessionUser, isAdmin } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const me = await getSessionUser();
  if (!me || !isAdmin(me.role)) return Response.json({ error: "Apenas administradores." }, { status: 403 });
  const logs = await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(300);
  const us = await db.select().from(users);
  const uMap = new Map(us.map((u) => [u.id, u]));
  return Response.json({
    logs: logs.map((l) => ({ ...l, userName: l.userId ? uMap.get(l.userId)?.name ?? `#${l.userId}` : "sistema" })),
  });
}
