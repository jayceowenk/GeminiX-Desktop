import Stripe from "stripe";
import { plans } from "../src/config/pricing.ts";
import { priceEnv } from "./billing.ts";

// Only price IDs are written to stdout, so operators can import the result
// into their deployment configuration without copying credentials.
const secret = process.env.STRIPE_SECRET_KEY;
if (!secret) throw Error("Set STRIPE_SECRET_KEY in the server environment.");
if (!secret.startsWith("sk_test_") && !process.argv.includes("--live"))
  throw Error(
    "Use a Stripe test key, or explicitly pass --live for the production merchant account.",
  );
const stripe = new Stripe(secret);
for (const plan of plans) {
  const productId = "geminix_" + plan.id.replaceAll("-", "_");
  const product = await stripe.products
    .retrieve(productId)
    .catch(async (err) => {
      if (
        !(err instanceof Stripe.errors.StripeInvalidRequestError) ||
        err.code !== "resource_missing"
      )
        throw err;
      return stripe.products.create(
        {
          id: productId,
          name: "GeminiX " + plan.name,
          metadata: { geminixPlan: plan.id },
        },
        { idempotencyKey: productId },
      );
    });
  if (
    product.deleted ||
    !product.active ||
    product.metadata.geminixPlan !== plan.id
  )
    throw Error("Unexpected Stripe product " + productId);
  for (const promo of plan.standard === plan.promo ? [false] : [false, true]) {
    const cents = promo ? plan.promo : plan.standard;
    const lookup =
      productId + "_" + (promo ? "jan2027" : "standard") + "_" + cents;
    const existing = await stripe.prices.list({
      lookup_keys: [lookup],
      limit: 1,
    });
    const price =
      existing.data[0] ??
      (await stripe.prices.create(
        {
          product: productId,
          currency: "usd",
          unit_amount: cents,
          lookup_key: lookup,
          ...(plan.kind === "subscription"
            ? { recurring: { interval: "month" as const } }
            : {}),
        },
        { idempotencyKey: lookup },
      ));
    if (
      !price.active ||
      price.product !== productId ||
      price.currency !== "usd" ||
      price.unit_amount !== cents ||
      (plan.kind === "subscription"
        ? price.recurring?.interval !== "month" ||
          price.recurring.interval_count !== 1
        : !!price.recurring)
    )
      throw Error("Unexpected Stripe price " + lookup);
    console.log(priceEnv(plan, promo) + "=" + price.id);
  }
}
