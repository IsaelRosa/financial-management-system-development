"use client";

import { useCallback, useEffect, useState } from "react";

export type User = { id: number; name: string; username: string; role: string };

export async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Erro na operação.");
  return data;
}

export function useUser() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    fetch("/api/auth?action=me")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => setUser(d.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);
  return { user, loading, setUser };
}

export type Catalog = {
  entities: { id: number; name: string; shortName: string | null; cnpj: string | null; active: boolean }[];
  contacts: { id: number; name: string; kind: string; document: string | null; phone: string | null; email: string | null; active: boolean }[];
  paymentMethods: { id: number; name: string; active: boolean }[];
  groups: { id: number; type: string; code: string | null; name: string; active: boolean }[];
  chartAccounts: { id: number; groupId: number | null; type: string; code: string | null; name: string; active: boolean }[];
  wallets: { id: number; name: string; description: string | null; color: string; initialBalance: string; active: boolean }[];
  financialAccounts: { id: number; name: string; bank: string | null; agency: string | null; accountNumber: string | null; type: string; initialBalance: string; active: boolean }[];
  users: { id: number; name: string; username: string; role: string | null; active: boolean }[];
  settings: Record<string, string>;
};

const emptyCatalog: Catalog = {
  entities: [],
  contacts: [],
  paymentMethods: [],
  groups: [],
  chartAccounts: [],
  wallets: [],
  financialAccounts: [],
  users: [],
  settings: {},
};

export function useCatalog() {
  const [catalog, setCatalog] = useState<Catalog>(emptyCatalog);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api("/api/catalog?resource=all");
      setCatalog({ ...emptyCatalog, ...d });
    } catch {
      /* keep empty */
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);
  return { catalog, loading, reload };
}
