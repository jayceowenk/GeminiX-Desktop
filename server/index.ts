import { fileURLToPath } from "node:url";
import express, { type ErrorRequestHandler } from "express";
import Stripe from "stripe";
import { ZodError } from "zod";
import { account } from "./account.ts";
import { billing } from "./billing.ts";
import { relay } from "./relay.ts";
import { HttpError, limit } from "./http.ts";
import { store } from "./store.ts";

const env = process.env;
const publicUrl = env.PUBLIC_URL ?? "http://127.0.0.1:8787";
const url = new URL(publicUrl);
if (
  url.protocol !== "https:" &&
  !(
    url.protocol === "http:" &&
    ["127.0.0.1", "localhost"].includes(url.hostname)
  )
)
  throw Error("PUBLIC_URL must be HTTPS outside local development");
const jwtSecret = env.JWT_ACCESS_SECRET ?? "";
if (Buffer.byteLength(jwtSecret) < 32)
  throw Error("JWT_ACCESS_SECRET must have at least 32 random bytes");
const app = express();
app.disable("x-powered-by");
if (env.TRUST_INGRESS === "true") app.set("trust proxy", 1);
const origins = new Set(
  (
    env.DESKTOP_ORIGINS ??
    "http://localhost:1420,http://tauri.localhost,https://tauri.localhost,tauri://localhost"
  ).split(","),
);
app.use((req, res, next) => {
  const origin = req.get("origin");
  res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  if (origin) {
    if (!origins.has(origin) && origin !== url.origin) {
      res.status(403).json({ error: "Origin not allowed." });
      return;
    }
    res.set({
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers":
        "authorization, content-type, x-goog-api-key, x-goog-api-client",
      Vary: "Origin",
    });
    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
  }
  next();
});
const frameAncestors =
  [...origins].filter((origin) => origin !== "null").join(" ") || "'none'";
const frameCsp =
  "default-src 'none'; script-src 'self' https://js.stripe.com https://checkout.stripe.com; connect-src 'self' https://api.stripe.com https://r.stripe.com https://m.stripe.network https://checkout.stripe.com; frame-src https://js.stripe.com https://hooks.stripe.com https://checkout.stripe.com https://m.stripe.network; style-src 'unsafe-inline'; img-src data: https://*.stripe.com; form-action https://checkout.stripe.com; frame-ancestors " +
  frameAncestors;
app.get("/checkout/embed", (_req, res) => {
  const escaped = [...origins]
    .join(",")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
  res
    .set("Content-Security-Policy", frameCsp)
    .type("html")
    .send(
      `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="desktop-origins" content="${escaped}"><title>Stripe Checkout</title><div id="checkout"></div><script type="module" src="/checkout/frame.mjs"></script></html>`,
    );
});
app.get("/checkout/frame.mjs", (_req, res) =>
  res.sendFile(
    fileURLToPath(new URL("./public/checkout.mjs", import.meta.url)),
  ),
);
const json = express.json({ limit: "64kb" });
const modelJson = express.json({ limit: "24mb" });
const raw = express.raw({ type: "application/json", limit: "512kb" });
app.use("/v1beta", limit(120, 60_000));
app.use((req, res, next) => {
  if (req.path === "/api/billing/webhook") return raw(req, res, next);
  if (req.path.startsWith("/v1beta/")) return modelJson(req, res, next);
  return json(req, res, next);
});
const dbLocation = env.DATABASE_URL ?? "file:server/geminix.sqlite";
if (!dbLocation.startsWith("file:") && dbLocation !== ":memory:")
  throw Error("Use a SQLite file: URL");
const db = store(
  dbLocation.startsWith("file:") ? dbLocation.slice(5) : dbLocation,
);
const accounts = account(app, db, new TextEncoder().encode(jwtSecret));
if (
  env.STRIPE_SECRET_KEY?.startsWith("sk_live_") &&
  (url.protocol !== "https:" ||
    !env.STRIPE_WEBHOOK_SECRET ||
    !env.STRIPE_PUBLISHABLE_KEY?.startsWith("pk_live_") ||
    !env.RELAY_GEMINI_API_KEY)
)
  throw Error(
    "Live billing requires HTTPS, live Stripe settings, and a relay upstream key.",
  );
const stripe = env.STRIPE_SECRET_KEY
  ? new Stripe(env.STRIPE_SECRET_KEY, { timeout: 15000, maxNetworkRetries: 1 })
  : null;
billing(app, db, accounts, stripe, {
  publicUrl,
  promo: env.NEW_YEAR_PROMO === "true",
  publishableKey: env.STRIPE_PUBLISHABLE_KEY,
  webhookSecret: env.STRIPE_WEBHOOK_SECRET,
});
const models = new Map<string, number>(
  (env.RELAY_MODELS ?? "gemini-3.8-flash:1,gemini-2.5-flash:1")
    .split(",")
    .map((value) => {
      const [model, w] = value.trim().split(":");
      const weight = Number(w ?? 1);
      if (!model || !Number.isFinite(weight) || weight <= 0 || weight > 10)
        throw Error("Invalid RELAY_MODELS entry");
      return [model, weight];
    }),
);
relay(app, db, env.RELAY_GEMINI_API_KEY, models);
app.get("/healthz", (_req, res) => {
  res.json({ ok: true });
});
const handle: ErrorRequestHandler = (error, _req, res, _next) => {
  void _next;
  if (res.headersSent) {
    res.end();
    return;
  }
  if (error instanceof ZodError) {
    res
      .status(400)
      .json({ error: error.issues[0]?.message ?? "Invalid input." });
    return;
  }
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  if (error instanceof Stripe.errors.StripeError) {
    res.status(502).json({ error: "Stripe is temporarily unavailable." });
    return;
  }
  if (error?.type === "entity.parse.failed") {
    res.status(400).json({ error: "Malformed JSON request." });
    return;
  }
  if (error?.type === "entity.too.large") {
    res.status(413).json({ error: "Request too large." });
    return;
  }
  // Avoid logging request bodies, headers or upstream error content.
  res
    .status(500)
    .json({ error: "The GeminiX service could not complete the request." });
};
app.use(handle);
const port = Number(env.PORT ?? 8787);
app.listen(port, env.BIND_ADDRESS ?? "127.0.0.1", () =>
  console.info("GeminiX account service listening on", port),
);
