import { loadStripe } from "@stripe/stripe-js/pure";
import type { StripeEmbeddedCheckout } from "@stripe/stripe-js";

const frameOrigins = new Set(
  document
    .querySelector<HTMLMetaElement>("meta[name=desktop-origins]")
    ?.content.split(","),
);
let checkout: StripeEmbeddedCheckout | undefined;
let starting = false;
const status = (state: "ready" | "mounted" | "error") =>
  window.parent.postMessage({ type: "geminix-checkout", state }, "*");

function credentials(message: unknown): message is {
  type: "stripe-session";
  publishableKey: string;
  clientSecret: string;
} {
  if (!message || typeof message !== "object") return false;
  const input = message as Record<string, unknown>;
  return (
    input.type === "stripe-session" &&
    typeof input.publishableKey === "string" &&
    /^pk_(test|live)_/.test(input.publishableKey) &&
    typeof input.clientSecret === "string" &&
    input.clientSecret.startsWith("cs_")
  );
}
async function mount(publishableKey: string, clientSecret: string) {
  if (starting) return;
  starting = true;
  try {
    const stripe = await loadStripe(publishableKey);
    if (!stripe) throw Error("Stripe unavailable");
    const embedded = await stripe.createEmbeddedCheckoutPage({ clientSecret });
    embedded.mount("#checkout");
    checkout = embedded;
    status("mounted");
  } catch {
    status("error");
  }
}
window.addEventListener("message", (event) => {
  if (
    event.source !== window.parent ||
    !frameOrigins.has(event.origin) ||
    !credentials(event.data)
  )
    return;
  void mount(event.data.publishableKey, event.data.clientSecret);
});
window.addEventListener("pagehide", () => checkout?.destroy());
status("ready");
