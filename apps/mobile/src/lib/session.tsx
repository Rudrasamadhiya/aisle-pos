/**
 * Session: the anonymous device id (owns a guest cart), the sign-in token
 * and the server address. Persisted in the OS keychain/keystore via
 * expo-secure-store — never in plain AsyncStorage, since the token is a
 * credential.
 */
import * as Crypto from "expo-crypto";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, configureApi, discoveredBaseUrl } from "./api";
import { storage } from "./storage";
import type { Customer } from "./types";

const K = { device: "aisle.deviceId", token: "aisle.token", customer: "aisle.customer", base: "aisle.baseUrl" } as const;

interface SessionValue {
  ready: boolean;
  deviceId: string | null;
  token: string | null;
  customer: Customer | null;
  baseUrl: string;
  signIn: (token: string, customer: Customer) => Promise<void>;
  signOut: () => Promise<void>;
  setCustomer: (c: Customer) => void;
  setBaseUrl: (url: string | null) => Promise<void>;
}

const Ctx = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [ready, setReady] = useState(false);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [customer, setCustomerState] = useState<Customer | null>(null);
  const [baseUrl, setBase] = useState(discoveredBaseUrl());

  const clearAuth = useCallback(async () => {
    await Promise.all([storage.remove(K.token), storage.remove(K.customer)]);
    configureApi({ token: null });
    setToken(null);
    setCustomerState(null);
  }, []);

  useEffect(() => {
    (async () => {
      let id = await storage.get(K.device);
      if (!id) {
        id = `dev_${Crypto.randomUUID().replace(/-/g, "")}`;
        await storage.set(K.device, id);
      }
      const [t, c, b] = await Promise.all([storage.get(K.token), storage.get(K.customer), storage.get(K.base)]);
      const base = b || discoveredBaseUrl();
      configureApi({ deviceId: id, token: t, baseUrl: base, onUnauthorized: () => void clearAuth() });
      setDeviceId(id);
      setToken(t);
      setBase(base);
      if (c) {
        try {
          setCustomerState(JSON.parse(c));
        } catch {
          /* ignore a corrupt cache */
        }
      }
      setReady(true);
    })();
  }, [clearAuth]);

  const signIn = useCallback(async (t: string, c: Customer) => {
    await Promise.all([storage.set(K.token, t), storage.set(K.customer, JSON.stringify(c))]);
    configureApi({ token: t });
    setToken(t);
    setCustomerState(c);
    // The guest cart is now attached to the account; everything re-fetches as the member.
    await qc.invalidateQueries();
  }, [qc]);

  const signOut = useCallback(async () => {
    await api("/auth/logout", { body: {} }).catch(() => undefined);
    await clearAuth();
    qc.clear();
  }, [clearAuth, qc]);

  const setCustomer = useCallback((c: Customer) => {
    setCustomerState(c);
    void storage.set(K.customer, JSON.stringify(c));
  }, []);

  const setBaseUrl = useCallback(async (url: string | null) => {
    const next = url?.trim().replace(/\/$/, "") || discoveredBaseUrl();
    if (url) await storage.set(K.base, next);
    else await storage.remove(K.base);
    configureApi({ baseUrl: next });
    setBase(next);
    qc.clear();
  }, [qc]);

  const value = useMemo(
    () => ({ ready, deviceId, token, customer, baseUrl, signIn, signOut, setCustomer, setBaseUrl }),
    [ready, deviceId, token, customer, baseUrl, signIn, signOut, setCustomer, setBaseUrl],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession must be used inside SessionProvider");
  return v;
}
