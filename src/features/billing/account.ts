import { useEffect, useState } from "react";
import { control, native } from "../../ui";
import type { BillingModel } from "../../config/pricing";

export const relayBase = String(
  import.meta.env.VITE_GEMINIX_ACCOUNT_URL || "http://127.0.0.1:8787",
).replace(/\/$/, "");
export type AccountInfo = {
  email: string;
  wallet: {
    prepaidBalance: number;
    subscriptionBalance: number;
    totalBalance: number;
  };
  subscription: {
    planId: string;
    status: string;
    currentPeriodEnd: number;
    cancelAtPeriodEnd: number;
  } | null;
  canManageBilling: boolean;
  tokens: {
    id: string;
    label: string;
    keyPrefix: string;
    lastUsedAt: number | null;
  }[];
};
type Pair = { accessToken: string; refreshToken: string };
type Key = { id: string; token: string };
type Vault = Pair & {
  origin: string;
  key?: Key;
  provider?: "relay" | "byok";
  checkout?: string;
};
export type Choice = { planId: string; billingModel: BillingModel };
export type Checkout = Choice & {
  id: string;
  clientSecret?: string;
  url?: string;
  publishableKey?: string;
};
type Catalog = { promo: boolean; embedded: boolean; available: string[] };

class ServiceError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
  token?: string,
): Promise<T> {
  const url = new URL(relayBase);
  if (
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["127.0.0.1", "localhost"].includes(url.hostname))
    )
  )
    throw Error("Invalid GeminiX account server URL.");
  const r = await fetch(relayBase + path, {
    method,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = r.status === 204 ? undefined : await r.json();
  if (!r.ok)
    throw new ServiceError(r.status, data?.error ?? "Account service failed.");
  return data as T;
}

let vault: Vault | null = null;
let loaded: Promise<void> | undefined;
let refreshing: Promise<void> | undefined;
const listeners = new Set<() => void>();
const broadcast = () => {
  for (const listener of listeners) listener();
};
async function save(next: Vault | null) {
  await control("account_vault", next ?? false);
  vault = next;
  broadcast();
}
function load() {
  loaded ??= control<Vault | null>("account_vault")
    .then((value) => {
      if (value?.origin === relayBase) {
        vault = value;
        broadcast();
      }
    })
    .catch((error) => {
      loaded = undefined;
      throw error;
    });
  return loaded;
}
async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  if (!vault) throw new ServiceError(401, "Sign in to continue.");
  try {
    return await request<T>(path, method, body, vault.accessToken);
  } catch (error) {
    if (!(error instanceof ServiceError) || error.status !== 401 || !vault)
      throw error;
    const previous = vault;
    refreshing ??= request<Pair>("/api/auth/refresh", "POST", {
      refreshToken: previous.refreshToken,
    })
      .then(async (pair) => {
        if (vault?.refreshToken === previous.refreshToken)
          await save({ ...vault, ...pair });
      })
      .catch(async (e) => {
        if (
          e instanceof ServiceError &&
          e.status === 401 &&
          vault?.refreshToken === previous.refreshToken
        )
          await save(null);
        throw e;
      })
      .finally(() => {
        refreshing = undefined;
      });
    await refreshing;
    if (!vault) throw new ServiceError(401, "Sign in again.");
    return request<T>(path, method, body, vault.accessToken);
  }
}
let info: AccountInfo | null = null;
async function refreshInfo() {
  const next = await api<AccountInfo>("/api/account/me");
  if (!vault) return;
  info = next;
  if (vault.key && !next.tokens.some((k) => k.id === vault?.key?.id))
    await save({ ...vault, key: undefined, provider: "byok" });
  broadcast();
}
export function relayCredential() {
  return vault?.provider === "relay" ? vault.key?.token : undefined;
}
export function useAccount() {
  const [, render] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    const listener = () => render((n) => n + 1);
    listeners.add(listener);
    if (native)
      void load()
        .then(() => vault && refreshInfo())
        .catch((e) => setError(String(e)));
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return {
    info: vault ? info : null,
    signedIn: !!vault,
    relay: !!relayCredential(),
    localKey: vault?.key?.id,
    error,
    pendingCheckout: vault?.checkout,
  };
}
export async function signIn(
  mode: "login" | "register",
  email: string,
  password: string,
) {
  await load();
  const pair = await request<Pair>("/api/auth/" + mode, "POST", {
    email,
    password,
    deviceName: "GeminiX Desktop",
  });
  await save({ ...pair, origin: relayBase, provider: "byok" });
  info = null;
  await refreshInfo();
}
export async function signOut() {
  await api("/api/auth/logout", "POST");
  await save(null);
  info = null;
}
export const catalog = () => request<Catalog>("/api/billing/catalog");
export async function provider(relay: boolean) {
  if (!vault) {
    if (relay) throw Error("Sign in to enable the private relay.");
    return;
  }
  if (relay && !vault.key)
    throw Error("Create a relay key on this device first.");
  await save({ ...vault, provider: relay ? "relay" : "byok" });
}
export async function createKey(rotateId?: string) {
  const key = await api<Key>("/api/account/tokens", "POST", {
    label: "GeminiX Desktop",
    rotateId,
  });
  if (vault) await save({ ...vault, key });
  await refreshInfo();
}
export async function revokeKey(id: string) {
  await api("/api/account/tokens/" + encodeURIComponent(id), "DELETE");
  await refreshInfo();
}
export async function copyKey() {
  if (!vault?.key) throw Error("This device does not have a copy of the key.");
  await navigator.clipboard.writeText(vault.key.token);
}
export async function changePassword(
  currentPassword: string,
  newPassword: string,
  revokeOthers: boolean,
) {
  await api("/api/account/password", "PATCH", {
    currentPassword,
    newPassword,
    revokeOthers,
  });
}
export async function checkout(
  choice: Choice,
  uiMode: "embedded" | "hosted",
  replaceSessionId?: string,
) {
  const result = await api<Omit<Checkout, keyof Choice>>(
    "/api/billing/create-checkout-session",
    "POST",
    { ...choice, uiMode, replaceSessionId },
  );
  if (vault) await save({ ...vault, checkout: result.id });
  return { ...result, ...choice };
}
export async function stripeBrowser(url: string) {
  await control("billing_open", url);
}
export async function billingPortal() {
  const { url } = await api<{ url: string }>(
    "/api/billing/portal-session",
    "POST",
  );
  await stripeBrowser(url);
}
export async function resumeCheckout(id: string) {
  return api<Checkout>(
    "/api/billing/session-status?resume=1&session_id=" + encodeURIComponent(id),
  );
}
export async function paymentStatus(id: string) {
  const result = await api<{
    status: "pending" | "expired" | "fulfilled";
    key?: Key;
  }>("/api/billing/session-status?session_id=" + encodeURIComponent(id));
  if (result.status !== "pending" && vault) {
    await save({
      ...vault,
      checkout: undefined,
      ...(result.key
        ? { key: result.key, provider: "relay" }
        : result.status === "fulfilled" && vault.key
          ? { provider: "relay" }
          : {}),
    });
    await refreshInfo();
  }
  return result.status;
}
export { refreshInfo };
