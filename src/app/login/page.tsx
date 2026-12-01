"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Church } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth?action=login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Falha no login.");
      router.replace("/");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Falha no login.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#1b2547] p-4">
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="bg-[#1b2547] px-8 pb-8 pt-10 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#c9a227]">
            <Church className="h-9 w-9 text-[#1b2547]" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-white">Instituto Mater Eucharistica</h1>
          <p className="text-sm text-[#c9a227]">Colégio Gratia Plena · Gestão Financeira</p>
        </div>
        <form onSubmit={submit} className="space-y-4 px-8 py-8">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Usuário</label>
            <input
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-[#1b2547] focus:ring-2 focus:ring-[#1b2547]/15"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Ex.: admin"
              autoFocus
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Senha</label>
            <input
              type="password"
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-[#1b2547] focus:ring-2 focus:ring-[#1b2547]/15"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </div>
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{error}</p>}
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-[#1b2547] py-2.5 text-sm font-bold text-white hover:bg-[#232f5c] disabled:opacity-50"
          >
            {loading ? "Entrando…" : "Entrar no sistema"}
          </button>
          <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-500">
            <p className="font-semibold text-slate-600">Acesso inicial (altere após entrar):</p>
            <p>admin / admin123 · financeiro / gratia123 · consulta / consulta123</p>
          </div>
        </form>
      </div>
    </div>
  );
}
