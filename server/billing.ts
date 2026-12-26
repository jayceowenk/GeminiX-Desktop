import { randomUUID } from "node:crypto";
import type { Express } from "express";
import type Stripe from "stripe";
import { z } from "zod";
import {
  findPlan,
  plans,
  promoActive,
  type Plan,
} from "../src/config/pricing.ts";
import { type Account } from "./account.ts";
import { endpoint, HttpError, limit } from "./http.ts";
import { now, type Checkout, type Store, type Subscription } from "./store.ts";

const objectId = (item: { id: string } | string | null | undefined) =>
  typeof item === "string" ? item : item?.id;
export const priceEnv = (plan: Plan, promo: boolean) =>
  "STRIPE_PRICE_" +
  plan.id.toUpperCase().replaceAll("-", "_") +
  "_" +
  (promo && plan.promo !== plan.standard ? "PROMO" : "STANDARD");
export function billing(
  app: Express,
  store: Store,
  account: Account,
  stripe: Stripe | null,
  config: {
    publicUrl: string;
    publishableKey?: string;
    webhookSecret?: string;
    promo: boolean;
  },
) {
  const stripeApi = () => {
    if (!stripe || !config.webhookSecret)
      throw new HttpError(503, "Stripe checkout is unavailable.");
    return stripe;
  };
  const priceId = (plan: Plan, promo: boolean) =>
    process.env[priceEnv(plan, promo)];
  const planForPrice = (id: string) =>
    plans.find((p) => priceId(p, false) === id || priceId(p, true) === id);
  const checkout = (id: string) =>
    store.get<Checkout>("SELECT * FROM checkouts WHERE id=?", id);
  const inCheckout = new Set<string>();
  const site = (path: string) => new URL(path, config.publicUrl).href;
  const returnUrl =
    site("/checkout/return") + "?session_id={CHECKOUT_SESSION_ID}";
  const status = (s: Stripe.Subscription) =>
    s.status === "active" || s.status === "trialing"
      ? "active"
      : s.status === "past_due" || s.status === "unpaid"
        ? "past_due"
        : s.status === "canceled" || s.status === "incomplete_expired"
          ? "canceled"
          : "incomplete";
  app.get(
    "/api/billing/catalog",
    endpoint((_req, res) => {
      const promo = promoActive(config.promo);
      res.json({
        promo,
        embedded: !!config.publishableKey,
        available: plans
          .filter((p) => stripe && config.webhookSecret && priceId(p, promo))
          .map((p) => p.id),
      });
    }),
  );
  app.get(
    "/checkout/return",
    endpoint((_req, res) => {
      res
        .type("html")
        .send(
          "<!doctype html><html lang='en'><title>GeminiX Checkout</title><h1>Return to GeminiX Desktop</h1><p>GeminiX will check your payment status securely. You can close this tab.</p></html>",
        );
    }),
  );
  app.post(
    "/api/billing/create-checkout-session",
    limit(35, 60_000),
    endpoint(async (req, res) => {
      const api = stripeApi(),
        { user } = await account.authenticate(req);
      const data = z
        .object({
          planId: z.string(),
          billingModel: z.enum(["prepaid", "subscription"]),
          uiMode: z.enum(["embedded", "hosted"]),
          replaceSessionId: z.string().optional(),
        })
        .parse(req.body);
      const plan = findPlan(data.planId, data.billingModel);
      if (!plan) throw new HttpError(400, "Unknown pricing plan.");
      const promo = promoActive(config.promo),
        price = priceId(plan, promo);
      if (!price) throw new HttpError(503, "This plan is not configured.");
      if (data.uiMode === "embedded" && !config.publishableKey)
        throw new HttpError(503, "Open checkout in your browser.");
      if (inCheckout.has(user.id))
        throw new HttpError(409, "Checkout is already starting.");
      inCheckout.add(user.id);
      try {
        if (data.replaceSessionId) {
          const old = checkout(data.replaceSessionId);
          if (!old || old.userId !== user.id)
            throw new HttpError(404, "Checkout not found.");
          const previous = await api.checkout.sessions.retrieve(old.id);
          if (previous.status === "complete")
            throw new HttpError(
              409,
              "Payment already submitted. Wait for confirmation.",
            );
          if (previous.status === "open")
            await api.checkout.sessions.expire(old.id);
          store.run(
            "UPDATE checkouts SET expiresAt=? WHERE id=?",
            now(),
            old.id,
          );
        }
        if (plan.kind === "subscription") {
          const sub = store.subscription(user.id);
          const open = store.get<Checkout>(
            "SELECT * FROM checkouts WHERE userId=? AND expiresAt>? AND fulfilledAt IS NULL AND planId LIKE '%-monthly'",
            user.id,
            now(),
          );
          if ((sub && sub.status !== "canceled") || open)
            throw new HttpError(
              409,
              "Use Manage Billing or finish your existing subscription checkout.",
            );
        }
        const verifiedPrice = await api.prices.retrieve(price);
        if (
          !verifiedPrice.active ||
          verifiedPrice.currency !== "usd" ||
          verifiedPrice.unit_amount !== (promo ? plan.promo : plan.standard) ||
          (plan.kind === "subscription"
            ? verifiedPrice.recurring?.interval !== "month" ||
              verifiedPrice.recurring.interval_count !== 1
            : !!verifiedPrice.recurring)
        )
          throw new HttpError(503, "Stripe price does not match the catalog.");
        let customer = account.user(user.id)?.stripeCustomerId;
        if (!customer) {
          customer = (
            await api.customers.create(
              { email: user.email, metadata: { userId: user.id } },
              { idempotencyKey: "geminix-user-" + user.id },
            )
          ).id;
          store.run(
            "UPDATE users SET stripeCustomerId=?,updatedAt=? WHERE id=?",
            customer,
            now(),
            user.id,
          );
        }
        const metadata = {
          userId: user.id,
          planId: plan.id,
          billingModel: plan.kind,
          tokenAmount: String(plan.tokens),
          month1BonusTokens: String(promo ? plan.bonus : 0),
        };
        const embedded = data.uiMode === "embedded";
        const stripeSession = await api.checkout.sessions.create({
          customer,
          metadata,
          client_reference_id: user.id,
          ui_mode: embedded ? "embedded_page" : "hosted_page",
          mode: plan.kind === "prepaid" ? "payment" : "subscription",
          line_items: [{ price, quantity: 1 }],
          allow_promotion_codes: true,
          allowed_payment_method_types: ["card"],
          expires_at: now() + 31 * 60,
          ...(embedded
            ? {
                return_url: returnUrl,
                redirect_on_completion: "if_required" as const,
              }
            : { success_url: returnUrl, cancel_url: site("/checkout/return") }),
          ...(plan.kind === "subscription"
            ? { subscription_data: { metadata } }
            : {}),
        });
        store.run(
          "INSERT INTO checkouts VALUES(?,?,?,?,?,NULL,NULL,?)",
          stripeSession.id,
          user.id,
          price,
          plan.id,
          promo ? plan.bonus : 0,
          stripeSession.expires_at,
        );
        res.json({
          id: stripeSession.id,
          clientSecret: stripeSession.client_secret,
          url: stripeSession.url,
          publishableKey: embedded ? config.publishableKey : undefined,
        });
      } finally {
        inCheckout.delete(user.id);
      }
    }),
  );
  app.get(
    "/api/billing/session-status",
    endpoint(async (req, res) => {
      const { user } = await account.authenticate(req);
      const id = z.string().max(160).parse(req.query.session_id);
      const row = checkout(id);
      if (!row || row.userId !== user.id)
        throw new HttpError(404, "Checkout not found.");
      if (req.query.resume === "1") {
        if (row.fulfilledAt || row.expiresAt <= now())
          throw new HttpError(409, "This checkout can no longer be reopened.");
        const plan = findPlan(row.planId);
        const remote = await stripeApi().checkout.sessions.retrieve(row.id);
        if (!plan || remote.status !== "open")
          throw new HttpError(409, "The payment has already been submitted.");
        res.json({
          id: row.id,
          planId: plan.id,
          billingModel: plan.kind,
          url: remote.url,
          clientSecret: remote.client_secret,
          publishableKey: config.publishableKey,
        });
        return;
      }
      if (!row.fulfilledAt) {
        res.json({ status: row.expiresAt <= now() ? "expired" : "pending" });
        return;
      }
      const key = store.write(() => {
        if (
          !store.run(
            "UPDATE checkouts SET claimedAt=? WHERE id=? AND claimedAt IS NULL",
            now(),
            id,
          ).changes
        )
          return;
        if (
          !store.get(
            "SELECT id FROM relay_tokens WHERE userId=? AND revokedAt IS NULL",
            user.id,
          )
        )
          return account.mint(user.id, "GeminiX Desktop");
      });
      res.json({ status: "fulfilled", key });
    }),
  );
  app.post(
    "/api/billing/portal-session",
    endpoint(async (req, res) => {
      const { user } = await account.authenticate(req);
      if (!user.stripeCustomerId)
        throw new HttpError(
          409,
          "Billing is available after starting checkout.",
        );
      const { url } = await stripeApi().billingPortal.sessions.create({
        customer: user.stripeCustomerId,
        return_url: site("/checkout/return"),
      });
      res.json({ url });
    }),
  );

  async function checkoutFulfillment(session: Stripe.Checkout.Session) {
    if (
      session.payment_status !== "paid" &&
      session.payment_status !== "no_payment_required"
    )
      return () => {};
    const row = checkout(session.id);
    if (!row) throw new HttpError(503, "Checkout is still being recorded.");
    const plan = findPlan(row.planId),
      customer = account.user(row.userId)?.stripeCustomerId;
    if (
      !plan ||
      !customer ||
      customer !== objectId(session.customer) ||
      session.client_reference_id !== row.userId ||
      session.mode !== (plan.kind === "prepaid" ? "payment" : "subscription")
    )
      throw new HttpError(400, "Checkout details do not match.");
    const items = await stripeApi().checkout.sessions.listLineItems(
      session.id,
      { limit: 2 },
    );
    if (
      items.data.length !== 1 ||
      items.data[0]?.price?.id !== row.priceId ||
      items.data[0]?.quantity !== 1
    )
      throw new HttpError(400, "Checkout line item mismatch.");
    const subId = objectId(session.subscription);
    const sub = subId
      ? await stripeApi().subscriptions.retrieve(subId)
      : undefined;
    const period = sub?.items.data[0];
    if (plan.kind === "subscription" && (!sub || !period))
      throw new HttpError(503, "Subscription is still being recorded.");
    return () => {
      if (
        !store.run(
          "UPDATE checkouts SET fulfilledAt=? WHERE id=? AND fulfilledAt IS NULL",
          now(),
          session.id,
        ).changes
      )
        return;
      if (!sub || !period) {
        store.credit(
          row.userId,
          "prepaid",
          plan.tokens,
          "prepaid_purchase",
          session.id,
        );
        return;
      }
      store.run(
        "INSERT INTO subscriptions VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(stripeSubscriptionId) DO NOTHING",
        randomUUID(),
        row.userId,
        sub.id,
        plan.id,
        status(sub),
        period.current_period_start,
        period.current_period_end,
        Number(sub.cancel_at_period_end),
      );
      if (status(sub) === "active") {
        store.credit(
          row.userId,
          "subscription",
          plan.tokens,
          "sub_grant",
          session.id,
        );
        store.credit(
          row.userId,
          "subscription",
          row.bonus,
          "sub_bonus",
          session.id,
        );
      }
    };
  }
  function renew(invoice: Stripe.Invoice) {
    if (invoice.billing_reason !== "subscription_cycle") return;
    const id = objectId(invoice.parent?.subscription_details?.subscription);
    if (!id) return;
    const row = store.get<Subscription & { userId: string }>(
      "SELECT * FROM subscriptions WHERE stripeSubscriptionId=?",
      id,
    );
    if (!row)
      throw new HttpError(
        503,
        "Original subscription checkout has not been recorded.",
      );
    const line = invoice.lines.data.find(
      (item) =>
        item.parent?.subscription_item_details?.proration === false &&
        !!planForPrice(objectId(item.pricing?.price_details?.price) ?? ""),
    );
    const plan =
      line && planForPrice(objectId(line.pricing?.price_details?.price) ?? "");
    if (!line || !plan)
      throw new HttpError(409, "Invoice does not map to a GeminiX plan.");
    if (
      line.period.start <= row.currentPeriodStart ||
      row.status === "canceled"
    )
      return;
    const unused = store.wallet(row.userId).subscriptionBalance;
    const carried = plan.rollover ? Math.min(unused, plan.tokens) : 0;
    store.credit(
      row.userId,
      "subscription",
      carried - unused,
      "sub_rollover",
      invoice.id,
    );
    store.credit(
      row.userId,
      "subscription",
      plan.tokens,
      "sub_grant",
      invoice.id,
    );
    store.run(
      "UPDATE subscriptions SET planId=?,status='active',currentPeriodStart=?,currentPeriodEnd=? WHERE stripeSubscriptionId=?",
      plan.id,
      line.period.start,
      line.period.end,
      id,
    );
  }
  function sync(sub: Stripe.Subscription) {
    const row = store.get<Subscription & { userId: string }>(
      "SELECT * FROM subscriptions WHERE stripeSubscriptionId=?",
      sub.id,
    );
    if (!row) return;
    const next = status(sub),
      item = sub.items.data[0],
      plan = item && planForPrice(item.price.id);
    if (!item || item.current_period_start < row.currentPeriodStart) return;
    // The paid invoice advances the credited period. A status change cannot skip its grant.
    store.run(
      "UPDATE subscriptions SET status=?,cancelAtPeriodEnd=? WHERE stripeSubscriptionId=?",
      next,
      Number(sub.cancel_at_period_end),
      sub.id,
    );
    if (plan)
      store.run(
        "UPDATE subscriptions SET planId=? WHERE stripeSubscriptionId=?",
        plan.id,
        sub.id,
      );
    if (next === "canceled")
      store.credit(
        row.userId,
        "subscription",
        -store.wallet(row.userId).subscriptionBalance,
        "sub_rollover",
        sub.id,
      );
    if (next !== "active" || plan?.id !== "studio-monthly")
      store.run(
        "UPDATE relay_tokens SET revokedAt=? WHERE userId=? AND revokedAt IS NULL AND id NOT IN (SELECT id FROM relay_tokens WHERE userId=? AND revokedAt IS NULL ORDER BY rowid DESC LIMIT 1)",
        now(),
        row.userId,
        row.userId,
      );
  }
  app.post(
    "/api/billing/webhook",
    endpoint(async (req, res) => {
      const api = stripeApi();
      if (!config.webhookSecret)
        throw new HttpError(503, "Webhook signing is not configured.");
      let event: Stripe.Event;
      try {
        event = api.webhooks.constructEvent(
          req.body,
          req.get("stripe-signature") ?? "",
          config.webhookSecret,
        );
      } catch {
        throw new HttpError(400, "Webhook signature invalid.");
      }
      if (
        store.get(
          "SELECT eventId FROM processed_stripe_events WHERE eventId=?",
          event.id,
        )
      ) {
        res.json({ received: true });
        return;
      }
      let apply = () => {};
      switch (event.type) {
        case "checkout.session.completed":
        case "checkout.session.async_payment_succeeded":
          apply = await checkoutFulfillment(event.data.object);
          break;
        case "invoice.paid": {
          const invoice = event.data.object;
          apply = () => renew(invoice);
          break;
        }
        case "customer.subscription.updated":
        case "customer.subscription.deleted": {
          const sub = await api.subscriptions.retrieve(event.data.object.id);
          apply = () => sync(sub);
          break;
        }
      }
      store.write(() => {
        if (
          store.run(
            "INSERT OR IGNORE INTO processed_stripe_events VALUES(?,?)",
            event.id,
            now(),
          ).changes
        )
          apply();
      });
      res.json({ received: true });
    }),
  );
}
