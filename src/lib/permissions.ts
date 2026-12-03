/**
 * Controle de acesso baseado em perfis (RBAC).
 * Arquivo puro (sem dependências de servidor) para ser usado tanto no backend
 * (validação obrigatória) quanto no frontend (apenas para exibir/ocultar ações).
 */

export const ROLES = ["admin", "financeiro", "secretaria", "consulta"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<string, string> = {
  admin: "Administrador",
  financeiro: "Responsável Financeira",
  secretaria: "Secretária / Operacional",
  consulta: "Consulta",
};

export function roleLabel(role?: string | null): string {
  return ROLE_LABELS[role ?? ""] ?? "Consulta";
}

export function isValidRole(role: unknown): role is Role {
  return typeof role === "string" && (ROLES as readonly string[]).includes(role);
}

export type Permission =
  | "finance.read" // telas financeiras gerais (dashboard, lançamentos, relatórios…)
  | "cash.open"
  | "cash.close"
  | "cash.adjust"
  | "cash.view_all" // ver todos os lançamentos e o painel completo do caixa
  | "cash.view_own" // ver o caixa aberto e as próprias movimentações
  | "cash.register_in"
  | "cash.register_out"
  | "cash.attach"
  | "cash.reports"
  | "statement.import"
  | "statement.view"
  | "audit.view"
  | "users.manage";

type Subject = { role?: string | null; cashOutAllowed?: boolean | null } | null | undefined;

const MATRIX: Record<Role, Permission[]> = {
  admin: [
    "finance.read",
    "cash.open",
    "cash.close",
    "cash.adjust",
    "cash.view_all",
    "cash.view_own",
    "cash.register_in",
    "cash.register_out",
    "cash.attach",
    "cash.reports",
    "statement.import",
    "statement.view",
    "audit.view",
    "users.manage",
  ],
  financeiro: [
    "finance.read",
    "cash.view_all",
    "cash.view_own",
    "cash.register_in",
    "cash.register_out",
    "cash.attach",
    "cash.reports",
    "statement.import",
    "statement.view",
  ],
  secretaria: ["cash.view_own", "cash.register_in", "cash.attach"],
  consulta: ["finance.read", "cash.view_all", "cash.view_own", "cash.reports", "statement.view"],
};

export function can(user: Subject, perm: Permission): boolean {
  if (!user || !isValidRole(user.role)) return false;
  if (MATRIX[user.role].includes(perm)) return true;
  // Permissão individual: operacional pode registrar saídas se o administrador habilitar.
  if (perm === "cash.register_out" && user.role === "secretaria" && user.cashOutAllowed) return true;
  return false;
}

/** Rotas de tela permitidas por perfil (o backend também valida cada API). */
export function allowedPath(user: Subject, pathname: string): boolean {
  if (!user) return false;
  if (can(user, "finance.read")) {
    if (pathname.startsWith("/extratos") && !can(user, "statement.view")) return false;
    return true;
  }
  // perfil operacional
  return pathname === "/caixa" || pathname.startsWith("/caixa/historico");
}

export function homePath(user: Subject): string {
  return can(user, "finance.read") ? "/" : "/caixa";
}
