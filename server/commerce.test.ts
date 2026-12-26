import { once } from "node:events";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import express from "express";
import Stripe from "stripe";
import { expect, test, vi } from "vitest";
import { account } from "./account.ts";
import { billing } from "./billing.ts";
import { cost } from "./relay.ts";
import { now, store } from "./store.ts";
import { HttpError } from "./http.ts";
import { promoActive } from "../src/config/pricing.ts";

test("promo expiry and token metering use the same weighted units", () => {
  expect(promoActive(true, Date.parse("2027-01-31T23:59:59Z"))).toBe(true);
  expect(promoActive(true, Date.parse("2027-02-01T00:00:00Z"))).toBe(false);
  expect(
    cost(
      {
        promptTokenCount: 3000,
        cachedContentTokenCount: 2000,
        candidatesTokenCount: 400,
        thoughtsTokenCount: 100,
      },
      2,
    ),
  ).toBe(4);
});

test("wallet reserves subscription credits before prepaid and refunds unused credits once", () => {
  const s = store(":memory:"),
    id = randomUUID();
  s.run(
    "INSERT INTO users VALUES(?,?,?,NULL,?,?)",
    id,
    "wallet@example.org",
    "fixture",
    now(),
    now(),
  );
  s.run("INSERT INTO wallets(userId) VALUES(?)", id);
  s.write(() => {
    s.credit(id, "prepaid", 100, "prepaid_purchase", "p");
    s.credit(id, "subscription", 50, "sub_grant", "s");
  });
  const held = s.reserve(id, 75, "call")!;
  expect(held).toMatchObject({ subscription: 50, prepaid: 25 });
  expect(s.reserve(id, 76, "blocked")).toBeUndefined();
  s.refund(id, held, 30, "call");
  s.refund(id, held, 30, "call");
  expect(s.wallet(id)).toEqual({
    subscriptionBalance: 20,
    prepaidBalance: 100,
  });
  expect(() => s.run("DELETE FROM token_ledger")).toThrow("append-only");
  s.db.close();
});

test("sessions rotate, signed Stripe fulfillment is idempotent, and provisioning is single-use", async () => {
  const s = store(":memory:"),
    app = express(),
    secret = "whsec_fixture";
  const stripe = new Stripe("sk_test_fixture");
  const { webhooks } = stripe;
  const periodStart = now();
  let canceled = false;
  const stripeStub = {
    webhooks,
    subscriptions: {
      retrieve: vi.fn(async () => ({
        id: "sub_fixture",
        status: canceled ? "canceled" : "active",
        cancel_at_period_end: false,
        items: {
          data: [
            {
              current_period_start: periodStart + 86400,
              current_period_end: periodStart + 2 * 86400,
              price: { id: "price_monthly" },
            },
          ],
        },
      })),
    },
    prices: {
      retrieve: vi.fn(async () => ({
        active: true,
        unit_amount: 999,
        currency: "usd",
        recurring: null,
      })),
    },
    customers: { create: vi.fn(async () => ({ id: "cus_fixture" })) },
    checkout: {
      sessions: {
        create: vi.fn(async () => ({
          id: "cs_test_fixture",
          expires_at: now() + 1800,
          client_secret: "cs_test_secret",
        })),
        listLineItems: vi.fn(async () => ({
          data: [{ price: { id: "price_fixture" }, quantity: 1 }],
        })),
      },
    },
  } as unknown as Stripe;
  vi.stubEnv("STRIPE_PRICE_STARTER_PACK_STANDARD", "price_fixture");
  vi.stubEnv("STRIPE_PRICE_BUILDER_MONTHLY_STANDARD", "price_monthly");
  app.use((req, res, next) =>
    req.path.endsWith("/webhook")
      ? express.raw({ type: "application/json" })(req, res, next)
      : express.json()(req, res, next),
  );
  const accounts = account(
    app,
    s,
    new TextEncoder().encode("fixture-long-test-key-32-bytes-minIMUM"),
  );
  billing(app, s, accounts, stripeStub, {
    promo: true,
    publicUrl: "http://127.0.0.1",
    publishableKey: "pk_test_fixture",
    webhookSecret: secret,
  });
  app.use(
    (
      error: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      void _next;
      res
        .status(error instanceof HttpError ? error.status : 500)
        .json({ error: String(error) });
    },
  );
  const listener = app.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const host = "http://127.0.0.1:" + (listener.address() as AddressInfo).port;
  let accessToken = "";
  const request = (
    path: string,
    method = "GET",
    body?: unknown,
    headers?: Record<string, string>,
  ) =>
    fetch(host + path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(accessToken ? { authorization: "Bearer " + accessToken } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  try {
    const registration = await request("/api/auth/register", "POST", {
      email: " DEV@example.org ",
      password: "a long test password!",
      deviceName: "Windows test",
    });
    expect(registration.status).toBe(201);
    const saved = (await registration.json()) as {
      accessToken: string;
      refreshToken: string;
    };
    accessToken = saved.accessToken;
    const rotated = await request("/api/auth/refresh", "POST", {
      refreshToken: saved.refreshToken,
    });
    expect(rotated.status).toBe(200);
    accessToken = ((await rotated.json()) as { accessToken: string })
      .accessToken;
    expect(
      (
        await request("/api/auth/refresh", "POST", {
          refreshToken: saved.refreshToken,
        })
      ).status,
    ).toBe(401);

    const session = await request(
      "/api/billing/create-checkout-session",
      "POST",
      { planId: "starter-pack", billingModel: "prepaid", uiMode: "embedded" },
    );
    expect(session.status).toBe(200);
    const poll = "/api/billing/session-status?session_id=cs_test_fixture";
    expect(await (await request(poll)).json()).toEqual({ status: "pending" });
    const user = s.get<{ id: string }>("SELECT id FROM users")!;
    const event = {
      id: "evt_fixture",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_test_fixture",
          customer: "cus_fixture",
          client_reference_id: user.id,
          payment_status: "paid",
          mode: "payment",
        },
      },
    };
    expect((await request("/api/billing/webhook", "POST", event)).status).toBe(
      400,
    );
    for (const id of ["evt_fixture", "evt_fixture", "evt_equivalent"]) {
      const payload = { ...event, id };
      const signature = webhooks.generateTestHeaderString({
        payload: JSON.stringify(payload),
        secret,
      });
      expect(
        (
          await request("/api/billing/webhook", "POST", payload, {
            "stripe-signature": signature,
          })
        ).status,
      ).toBe(200);
    }
    s.run(
      "INSERT INTO subscriptions VALUES(?,?,?,?,?,?,?,?)",
      randomUUID(),
      user.id,
      "sub_fixture",
      "builder-monthly",
      "active",
      periodStart,
      periodStart + 86400,
      0,
    );
    s.credit(user.id, "subscription", 2500, "sub_grant", "opening");
    const invoice = {
      id: "evt_renewal",
      type: "invoice.paid",
      data: {
        object: {
          id: "in_fixture",
          billing_reason: "subscription_cycle",
          parent: { subscription_details: { subscription: "sub_fixture" } },
          lines: {
            data: [
              {
                parent: { subscription_item_details: { proration: false } },
                pricing: { price_details: { price: "price_monthly" } },
                period: {
                  start: periodStart + 86400,
                  end: periodStart + 2 * 86400,
                },
              },
            ],
          },
        },
      },
    };
    async function deliver(payload: unknown) {
      const signature = webhooks.generateTestHeaderString({
        payload: JSON.stringify(payload),
        secret,
      });
      return request("/api/billing/webhook", "POST", payload, {
        "stripe-signature": signature,
      });
    }
    expect((await deliver(invoice)).status).toBe(200);
    expect(
      (await deliver({ ...invoice, id: "evt_duplicate_invoice" })).status,
    ).toBe(200);
    expect(s.wallet(user.id)).toEqual({
      subscriptionBalance: 4000,
      prepaidBalance: 1000,
    });
    canceled = true;
    expect(
      (
        await deliver({
          id: "evt_cancel",
          type: "customer.subscription.deleted",
          data: { object: { id: "sub_fixture" } },
        })
      ).status,
    ).toBe(200);
    expect(s.wallet(user.id)).toEqual({
      subscriptionBalance: 0,
      prepaidBalance: 1000,
    });
    const fulfilled = (await (await request(poll)).json()) as {
      status: string;
      key: { id: string; token: string };
    };
    expect(fulfilled.key.token).toMatch(/^gx_live_/);
    expect(await (await request(poll)).json()).toEqual({ status: "fulfilled" });
    expect(
      (
        (await (await request("/api/account/me")).json()) as {
          wallet: { prepaidBalance: number };
        }
      ).wallet.prepaidBalance,
    ).toBe(1000);
    expect(
      (await request("/api/account/tokens", "POST", { label: "extra" })).status,
    ).toBe(409);
    expect(
      s.get<{ keyHash: string }>("SELECT keyHash FROM relay_tokens")?.keyHash,
    ).not.toBe(fulfilled.key.token);
    expect(
      (await request("/api/account/tokens/" + fulfilled.key.id, "DELETE"))
        .status,
    ).toBe(204);
    expect((await request("/api/auth/logout", "POST")).status).toBe(204);
    expect((await request("/api/account/me")).status).toBe(401);
  } finally {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => listener.close(() => resolve()));
    s.db.close();
  }
}, 20_000);
