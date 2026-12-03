"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Receipt,
  TrendingUp,
  Wallet,
  Banknote,
  Landmark,
  HandCoins,
  CircleDollarSign,
  CalendarRange,
  Target,
  FileCheck2,
  FileText,
  ListTree,
  Database,
  Settings,
  LogOut,
  Menu,
  X,
  Church,
  FileUp,
  History,
  Store,
  ClipboardList,
  BarChart3,
} from "lucide-react";
import { useUser } from "@/lib/client";
import { allowedPath, can, homePath, roleLabel as roleName, type Permission } from "@/lib/permissions";

const NAV: { href: string; label: string; icon: typeof LayoutDashboard; perm?: Permission }[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/caixa", label: "Caixa Diário", icon: Store, perm: "cash.view_own" },
  { href: "/caixa/historico", label: "Histórico de Caixas", icon: ClipboardList, perm: "cash.view_own" },
  { href: "/caixa/relatorios", label: "Relatórios de Caixa", icon: BarChart3, perm: "cash.reports" },
  { href: "/lancamentos", label: "Lançamentos", icon: Receipt },
  { href: "/fluxo-caixa", label: "Fluxo de Caixa", icon: TrendingUp },
  { href: "/carteiras", label: "Carteiras e Finalidades", icon: Wallet },
  { href: "/dinheiro", label: "Dinheiro Físico", icon: Banknote },
  { href: "/contas-bancarias", label: "Contas Bancárias", icon: Landmark },
  { href: "/extratos", label: "Importação de Extratos", icon: FileUp, perm: "statement.import" },
  { href: "/extratos/historico", label: "Histórico de Importações", icon: History, perm: "statement.view" },
  { href: "/pagar", label: "Contas a Pagar", icon: HandCoins },
  { href: "/receber", label: "Contas a Receber", icon: CircleDollarSign },
  { href: "/anual", label: "Controle Anual", icon: CalendarRange },
  { href: "/orcamento", label: "Orçamento e Metas", icon: Target },
  { href: "/prestacao", label: "Prestação de Contas", icon: FileCheck2 },
  { href: "/relatorios", label: "Relatórios", icon: FileText },
  { href: "/plano-contas", label: "Plano de Contas", icon: ListTree },
  { href: "/cadastros", label: "Cadastros", icon: Database },
  { href: "/configuracoes", label: "Configurações", icon: Settings },
];

export default function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading } = useUser();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
    // Perfis sem acesso à tela atual são levados à sua tela inicial (o backend também bloqueia as APIs).
    else if (!loading && user && !allowedPath(user, pathname)) router.replace(homePath(user));
  }, [loading, user, router, pathname]);

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  async function logout() {
    await fetch("/api/auth?action=logout", { method: "POST" });
    router.replace("/login");
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#1b2547]">
        <div className="text-center">
          <Church className="mx-auto h-12 w-12 text-[#c9a227]" />
          <p className="mt-3 text-sm font-semibold text-white">Carregando sistema financeiro…</p>
        </div>
      </div>
    );
  }
  if (!user) return null;
  if (!allowedPath(user, pathname)) return null;

  const roleLabel = roleName(user.role);
  const nav = NAV.filter((item) => allowedPath(user, item.href) && (!item.perm || can(user, item.perm)));

  return (
    <div className="min-h-screen bg-slate-100">
      {/* mobile topbar */}
      <div className="sticky top-0 z-40 flex items-center justify-between bg-[#1b2547] px-4 py-3 text-white lg:hidden">
        <div className="flex items-center gap-2">
          <Church className="h-6 w-6 text-[#c9a227]" />
          <div>
            <p className="text-sm font-bold leading-tight">IME · Gratia Plena</p>
            <p className="text-[11px] leading-tight text-slate-300">Gestão Financeira</p>
          </div>
        </div>
        <button onClick={() => setOpen(!open)} className="rounded-lg p-2 hover:bg-white/10" aria-label="Menu">
          {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
        </button>
      </div>

      <div className="flex">
        {/* sidebar */}
        <aside
          className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-[#1b2547] text-white transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
            open ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <div className="hidden items-center gap-3 border-b border-white/10 px-5 py-5 lg:flex">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#c9a227]">
              <Church className="h-6 w-6 text-[#1b2547]" />
            </div>
            <div>
              <p className="text-sm font-bold leading-tight">Instituto Mater</p>
              <p className="text-sm font-bold leading-tight">Eucharistica</p>
              <p className="mt-0.5 text-[11px] text-[#c9a227]">Colégio Gratia Plena</p>
            </div>
          </div>
          <div className="flex items-center gap-2 px-5 pb-3 pt-4 lg:hidden">
            <Church className="h-6 w-6 text-[#c9a227]" />
            <p className="text-sm font-bold">IME · Gratia Plena</p>
          </div>
          <nav className="sidebar-scroll flex-1 space-y-0.5 overflow-y-auto px-3 pb-4">
            {nav.map((item) => {
              const active = pathname === item.href;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium transition ${
                    active ? "bg-[#c9a227] text-[#1b2547]" : "text-slate-200 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  <Icon className="h-[18px] w-[18px] shrink-0" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <div className="border-t border-white/10 p-4">
            <p className="truncate text-sm font-semibold">{user.name}</p>
            <p className="text-xs text-slate-300">@{user.username} · {roleLabel}</p>
            <button
              onClick={logout}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-sm font-semibold hover:bg-white/20"
            >
              <LogOut className="h-4 w-4" /> Sair
            </button>
          </div>
        </aside>
        {open && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setOpen(false)} />}

        <main className="min-h-screen flex-1 p-4 sm:p-6 lg:p-8">
          <div className="mx-auto max-w-[1400px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
