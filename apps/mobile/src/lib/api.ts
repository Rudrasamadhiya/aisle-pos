/**
 * API client.
 *
 * Server discovery: in development the phone loads the app bundle from the
 * PC running `expo start`, so `Constants.expoConfig.hostUri` already holds
 * that PC's LAN address (e.g. 192.168.1.20:8081). The shopper API runs on
 * the same PC on port 3000 — so the app finds it with zero configuration.
 * A manual override (Settings) covers any other setup.
 */
import Constants from "expo-constants";

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details: Record<string, unknown> | null = null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function discoveredBaseUrl(): string {
  // A deployed API (e.g. https://aisle-shop.netlify.app), baked in at build/start time.
  const fixed = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/$/, "");
  if (fixed) return fixed;
  const host = Constants.expoConfig?.hostUri?.split(":")[0];
  return host ? `http://${host}:3000` : "http://localhost:3000";
}

interface ClientConfig {
  baseUrl: string;
  deviceId: string | null;
  token: string | null;
  onUnauthorized?: () => void;
}

let config: ClientConfig = { baseUrl: discoveredBaseUrl(), deviceId: null, token: null };

export function configureApi(patch: Partial<ClientConfig>) {
  config = { ...config, ...patch };
}
export const apiBaseUrl = () => config.baseUrl;

export async function api<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 15_000);
  init.signal?.addEventListener("abort", () => controller.abort());

  const headers: Record<string, string> = { Accept: "application/json" };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (config.deviceId) headers["X-Device-Id"] = config.deviceId;
  if (config.token) headers.Authorization = `Bearer ${config.token}`;

  let res: Response;
  try {
    res = await fetch(`${config.baseUrl}/api/v1${path}`, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });
  } catch (e) {
    throw new ApiError(
      "offline",
      (e as Error).name === "AbortError"
        ? "The store server took too long to answer."
        : `Can't reach the store server at ${config.baseUrl}. Is your phone on the same Wi-Fi?`,
      0,
    );
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError("bad_response", "The server sent something unexpected.", res.status);
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; details?: Record<string, unknown> } }).error ?? {};
    if (res.status === 401 && config.token) config.onUnauthorized?.();
    throw new ApiError(err.code ?? "error", err.message ?? `Request failed (${res.status})`, res.status, err.details ?? null);
  }
  return data as T;
}
