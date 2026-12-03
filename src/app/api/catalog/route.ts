import { db } from "@/db";
import {
  entities,
  contacts,
  paymentMethods,
  chartGroups,
  chartAccounts,
  wallets,
  financialAccounts,
  users,
  systemSettings,
  transactions,
} from "@/db/schema";
import { eq, sql } from "drizzle-orm";
import { getSessionUser, canWrite, isAdmin, hashPassword, audit } from "@/lib/auth";
import { can, isValidRole } from "@/lib/permissions";
import { ensureSeeded } from "@/lib/seed";

export const dynamic = "force-dynamic";

async function all() {
  const [ents, cts, pms, grps, charts, wals, accs, sets] = await Promise.all([
    db.select().from(entities).orderBy(entities.name),
    db.select().from(contacts).orderBy(contacts.name),
    db.select().from(paymentMethods).orderBy(paymentMethods.name),
    db.select().from(chartGroups).orderBy(chartGroups.type, chartGroups.code),
    db.select().from(chartAccounts).orderBy(chartAccounts.type, chartAccounts.code),
    db.select().from(wallets).orderBy(wallets.name),
    db.select().from(financialAccounts).orderBy(financialAccounts.name),
    db.select().from(systemSettings),
  ]);
  const us = await db.select({ id: users.id, name: users.name, username: users.username, role: users.role, active: users.active, cashOutAllowed: users.cashOutAllowed }).from(users).orderBy(users.name);
  return {
    entities: ents,
    contacts: cts,
    paymentMethods: pms,
    groups: grps,
    chartAccounts: charts,
    wallets: wals,
    financialAccounts: accs,
    users: us,
    settings: Object.fromEntries(sets.map((s) => [s.key, s.value])),
  };
}

export async function GET(req: Request) {
  await ensureSeeded().catch(() => {});
  const me = await getSessionUser();
  if (!me) return Response.json({ error: "Não autenticado" }, { status: 401 });
  const url = new URL(req.url);
  const resource = url.searchParams.get("resource") ?? "all";
  const data = await all();
  // Perfil operacional não precisa (nem deve) ver a lista de usuários do sistema.
  if (!can(me, "finance.read")) data.users = data.users.filter((u) => u.id === me.id);
  if (resource === "all") return Response.json(data);
  // @ts-expect-error index
  return Response.json({ [resource]: data[resource] ?? [] });
}

export async function POST(req: Request) {
  const me = await getSessionUser();
  if (!me || !canWrite(me.role)) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const url = new URL(req.url);
  const resource = url.searchParams.get("resource");
  const body = await req.json().catch(() => ({}));

  try {
    if (resource === "entities") {
      const [r] = await db.insert(entities).values({ name: body.name, shortName: body.shortName || null, cnpj: body.cnpj || null, active: body.active ?? true }).returning();
      await audit(me.id, "create", "entities", r.id, null, r);
      return Response.json(r);
    }
    if (resource === "contacts") {
      const [r] = await db.insert(contacts).values({ name: body.name, kind: body.kind || "fornecedor", document: body.document || null, phone: body.phone || null, email: body.email || null, active: body.active ?? true }).returning();
      await audit(me.id, "create", "contacts", r.id, null, r);
      return Response.json(r);
    }
    if (resource === "methods") {
      const [r] = await db.insert(paymentMethods).values({ name: body.name, active: body.active ?? true }).returning();
      await audit(me.id, "create", "payment_methods", r.id, null, r);
      return Response.json(r);
    }
    if (resource === "groups") {
      const [r] = await db.insert(chartGroups).values({ type: body.type, code: body.code || null, name: body.name, active: body.active ?? true }).returning();
      await audit(me.id, "create", "chart_groups", r.id, null, r);
      return Response.json(r);
    }
    if (resource === "chart") {
      const [r] = await db.insert(chartAccounts).values({ groupId: body.groupId || null, type: body.type, code: body.code || null, name: body.name, active: body.active ?? true }).returning();
      await audit(me.id, "create", "chart_accounts", r.id, null, r);
      return Response.json(r);
    }
    if (resource === "wallets") {
      const [r] = await db.insert(wallets).values({ entityId: body.entityId || null, name: body.name, description: body.description || null, color: body.color || "#0ea5e9", initialBalance: String(body.initialBalance ?? 0), active: body.active ?? true }).returning();
      await audit(me.id, "create", "wallets", r.id, null, r);
      return Response.json(r);
    }
    if (resource === "finaccounts") {
      const [r] = await db.insert(financialAccounts).values({ entityId: body.entityId || null, name: body.name, bank: body.bank || null, agency: body.agency || null, accountNumber: body.accountNumber || null, type: body.type || "corrente", initialBalance: String(body.initialBalance ?? 0), active: body.active ?? true }).returning();
      await audit(me.id, "create", "financial_accounts", r.id, null, r);
      return Response.json(r);
    }
    if (resource === "users") {
      if (!isAdmin(me.role)) return Response.json({ error: "Apenas administradores." }, { status: 403 });
      if (!body.username || !body.password) return Response.json({ error: "Usuário e senha obrigatórios." }, { status: 400 });
      const role = body.role || "consulta";
      if (!isValidRole(role)) return Response.json({ error: "Perfil inválido." }, { status: 400 });
      const [r] = await db.insert(users).values({ name: body.name || body.username, username: body.username, passwordHash: hashPassword(body.password), role, active: body.active ?? true, cashOutAllowed: body.cashOutAllowed === true }).returning();
      await audit(me.id, "create", "users", r.id, null, { username: r.username, role: r.role, active: r.active, cashOutAllowed: r.cashOutAllowed });
      return Response.json({ id: r.id, name: r.name, username: r.username, role: r.role, active: r.active, cashOutAllowed: r.cashOutAllowed });
    }
    if (resource === "settings") {
      if (!isAdmin(me.role)) return Response.json({ error: "Apenas administradores." }, { status: 403 });
      await db.execute(sql`insert into system_settings ("key", value) values (${body.key}, ${String(body.value ?? "")}) on conflict ("key") do update set value = excluded.value`);
      await audit(me.id, "update", "system_settings", null, null, body);
      return Response.json({ ok: true });
    }
    return Response.json({ error: "Recurso inválido" }, { status: 400 });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "Erro ao salvar";
    return Response.json({ error: msg }, { status: 400 });
  }
}

export async function PUT(req: Request) {
  const me = await getSessionUser();
  if (!me || !canWrite(me.role)) return Response.json({ error: "Sem permissão" }, { status: 403 });
  const url = new URL(req.url);
  const resource = url.searchParams.get("resource");
  const id = Number(url.searchParams.get("id"));
  if (!id) return Response.json({ error: "ID inválido" }, { status: 400 });
  const body = await req.json().catch(() => ({}));

  try {
    if (resource === "entities") {
      const old = await db.select().from(entities).where(eq(entities.id, id)).limit(1);
      const [r] = await db.update(entities).set({ name: body.name, shortName: body.shortName || null, cnpj: body.cnpj || null, active: body.active ?? true }).where(eq(entities.id, id)).returning();
      await audit(me.id, "update", "entities", id, old[0], r);
      return Response.json(r);
    }
    if (resource === "contacts") {
      const old = await db.select().from(contacts).where(eq(contacts.id, id)).limit(1);
      const [r] = await db.update(contacts).set({ name: body.name, kind: body.kind, document: body.document || null, phone: body.phone || null, email: body.email || null, active: body.active ?? true }).where(eq(contacts.id, id)).returning();
      await audit(me.id, "update", "contacts", id, old[0], r);
      return Response.json(r);
    }
    if (resource === "methods") {
      const [r] = await db.update(paymentMethods).set({ name: body.name, active: body.active ?? true }).where(eq(paymentMethods.id, id)).returning();
      await audit(me.id, "update", "payment_methods", id, null, r);
      return Response.json(r);
    }
    if (resource === "groups") {
      const [r] = await db.update(chartGroups).set({ type: body.type, code: body.code || null, name: body.name, active: body.active ?? true }).where(eq(chartGroups.id, id)).returning();
      await audit(me.id, "update", "chart_groups", id, null, r);
      return Response.json(r);
    }
    if (resource === "chart") {
      const [r] = await db.update(chartAccounts).set({ groupId: body.groupId || null, type: body.type, code: body.code || null, name: body.name, active: body.active ?? true }).where(eq(chartAccounts.id, id)).returning();
      await audit(me.id, "update", "chart_accounts", id, null, r);
      return Response.json(r);
    }
    if (resource === "wallets") {
      const old = await db.select().from(wallets).where(eq(wallets.id, id)).limit(1);
      const [r] = await db.update(wallets).set({ entityId: body.entityId || null, name: body.name, description: body.description || null, color: body.color, initialBalance: String(body.initialBalance ?? old[0]?.initialBalance ?? 0), active: body.active ?? true }).where(eq(wallets.id, id)).returning();
      await audit(me.id, "update", "wallets", id, old[0], r);
      return Response.json(r);
    }
    if (resource === "finaccounts") {
      const old = await db.select().from(financialAccounts).where(eq(financialAccounts.id, id)).limit(1);
      const [r] = await db.update(financialAccounts).set({ entityId: body.entityId || null, name: body.name, bank: body.bank || null, agency: body.agency || null, accountNumber: body.accountNumber || null, type: body.type, initialBalance: String(body.initialBalance ?? old[0]?.initialBalance ?? 0), active: body.active ?? true }).where(eq(financialAccounts.id, id)).returning();
      await audit(me.id, "update", "financial_accounts", id, old[0], r);
      return Response.json(r);
    }
    if (resource === "users") {
      if (!isAdmin(me.role)) return Response.json({ error: "Apenas administradores." }, { status: 403 });
      if (body.role !== undefined && !isValidRole(body.role)) return Response.json({ error: "Perfil inválido." }, { status: 400 });
      const before = await db.select({ username: users.username, role: users.role, active: users.active, cashOutAllowed: users.cashOutAllowed }).from(users).where(eq(users.id, id)).limit(1);
      const patch: Record<string, unknown> = { name: body.name, username: body.username, role: body.role, active: body.active };
      if (body.cashOutAllowed !== undefined) patch.cashOutAllowed = body.cashOutAllowed === true;
      if (body.password) patch.passwordHash = hashPassword(body.password);
      const [r] = await db.update(users).set(patch as never).where(eq(users.id, id)).returning();
      await audit(me.id, "update", "users", id, before[0], { username: r.username, role: r.role, active: r.active, cashOutAllowed: r.cashOutAllowed, passwordChanged: !!body.password });
      return Response.json({ id: r.id, name: r.name, username: r.username, role: r.role, active: r.active, cashOutAllowed: r.cashOutAllowed });
    }
    return Response.json({ error: "Recurso inválido" }, { status: 400 });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "Erro ao salvar";
    return Response.json({ error: msg }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  const me = await getSessionUser();
  if (!me || !isAdmin(me.role)) return Response.json({ error: "Apenas administradores podem excluir." }, { status: 403 });
  const url = new URL(req.url);
  const resource = url.searchParams.get("resource");
  const id = Number(url.searchParams.get("id"));
  if (!id) return Response.json({ error: "ID inválido" }, { status: 400 });

  try {
    if (resource === "entities") {
      const used = await db.execute(sql`select count(*)::int c from transactions where entity_id = ${id}`);
      // @ts-expect-error rows
      if ((used.rows?.[0]?.c ?? 0) > 0) return Response.json({ error: "Entidade possui lançamentos vinculados." }, { status: 400 });
      await db.delete(entities).where(eq(entities.id, id));
    } else if (resource === "contacts") await db.delete(contacts).where(eq(contacts.id, id));
    else if (resource === "methods") await db.delete(paymentMethods).where(eq(paymentMethods.id, id));
    else if (resource === "groups") await db.delete(chartGroups).where(eq(chartGroups.id, id));
    else if (resource === "chart") {
      const used = await db.execute(sql`select count(*)::int c from transactions where chart_account_id = ${id}`);
      // @ts-expect-error rows
      if ((used.rows?.[0]?.c ?? 0) > 0) return Response.json({ error: "Conta possui lançamentos. Desative em vez de excluir." }, { status: 400 });
      await db.delete(chartAccounts).where(eq(chartAccounts.id, id));
    } else if (resource === "wallets") {
      const used = await db.execute(sql`select count(*)::int c from transactions where wallet_id = ${id}`);
      // @ts-expect-error rows
      if ((used.rows?.[0]?.c ?? 0) > 0) return Response.json({ error: "Carteira possui lançamentos. Desative em vez de excluir." }, { status: 400 });
      await db.delete(wallets).where(eq(wallets.id, id));
    } else if (resource === "finaccounts") {
      const used = await db.execute(sql`select count(*)::int c from transactions where financial_account_id = ${id}`);
      // @ts-expect-error rows
      if ((used.rows?.[0]?.c ?? 0) > 0) return Response.json({ error: "Conta possui lançamentos. Desative em vez de excluir." }, { status: 400 });
      await db.delete(financialAccounts).where(eq(financialAccounts.id, id));
    } else if (resource === "users") {
      if (id === me.id) return Response.json({ error: "Você não pode excluir a si mesmo." }, { status: 400 });
      await db.delete(users).where(eq(users.id, id));
    } else return Response.json({ error: "Recurso inválido" }, { status: 400 });
    await audit(me.id, "delete", resource, id);
    return Response.json({ ok: true });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "Erro ao excluir";
    return Response.json({ error: msg }, { status: 400 });
  }
}
