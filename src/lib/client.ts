"use client";

import { useCallback, useEffect, useState } from "react";

export type User = { id: number; name: string; username: string; role: string; cashOutAllowed?: boolean };

export async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || "Erro na operação.", res.status, data);
  return data;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly data: Record<string, unknown>) {
    super(message);
  }
}

/** Envio multipart (arquivos). O navegador define o boundary do Content-Type. */
export async function apiForm(path: string, form: FormData, method = "POST") {
  const res = await fetch(path, { method, body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || "Erro na operação.", res.status, data);
  return data;
}

/**
 * Busca dados de uma API (GET) com recarga manual e, opcionalmente, atualização periódica.
 * `stale` indica que os dados exibidos ainda são de uma URL anterior.
 */
export function useApiData<T>(url: string | null, opts?: { pollMs?: number }) {
  const [state, setState] = useState<{ url: string | null; data: T | null; error: string; updatedAt: Date | null }>({ url: null, data: null, error: "", updatedAt: null });
  const [loading, setLoading] = useState(url !== null);
  const [nonce, setNonce] = useState(0);
  const pollMs = opts?.pollMs ?? 0;
  useEffect(() => {
    if (!url) return;
    let alive = true;
    const run = () =>
      api(url)
        .then((d) => alive && setState({ url, data: d as T, error: "", updatedAt: new Date() }))
        .catch((e) => alive && setState((s) => ({ ...s, error: e instanceof Error ? e.message : "Erro ao carregar." })))
        .finally(() => alive && setLoading(false));
    run();
    const t = pollMs ? setInterval(() => document.visibilityState === "visible" && run(), pollMs) : null;
    return () => {
      alive = false;
      if (t) clearInterval(t);
    };
  }, [url, nonce, pollMs]);
  const reload = useCallback(() => {
    setLoading(true);
    setNonce((n) => n + 1);
  }, []);
  return { data: state.data, error: state.error, updatedAt: state.updatedAt, stale: state.url !== url, loading, reload };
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
  users: { id: number; name: string; username: string; role: string | null; active: boolean; cashOutAllowed?: boolean }[];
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
