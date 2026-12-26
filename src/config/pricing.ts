export const PROMO_END_ISO = "2027-01-31T23:59:59Z";
export const TOKEN_INFO =
  "1 GeminiX Privacy Token is approximately 1,000 raw LLM tokens on standard models. Model tiers and cached context can change the rate. GeminiX does not log relay prompts or use your code for training.";
export const plans = [
  {
    id: "starter-pack",
    kind: "prepaid",
    name: "Starter",
    tokens: 1000,
    standard: 999,
    promo: 999,
    bonus: 0,
    rollover: false,
    description: "Try the private relay or use it for light weekly tasks.",
  },
  {
    id: "builder-pack",
    kind: "prepaid",
    name: "Builder",
    tokens: 2000,
    standard: 1998,
    promo: 1599,
    bonus: 0,
    rollover: false,
    description: "For solo developers coding a few times a week.",
  },
  {
    id: "pro-pack",
    kind: "prepaid",
    name: "Pro",
    tokens: 4000,
    standard: 3996,
    promo: 2799,
    bonus: 0,
    rollover: false,
    description: "Daily coding, multi-file edits and MCP workflows.",
  },
  {
    id: "studio-pack",
    kind: "prepaid",
    name: "Studio",
    tokens: 10000,
    standard: 9990,
    promo: 5999,
    bonus: 0,
    rollover: false,
    description: "For longer agent sessions and frequent tool use.",
  },
  {
    id: "starter-monthly",
    kind: "subscription",
    name: "Starter Monthly",
    tokens: 1000,
    standard: 899,
    promo: 899,
    bonus: 0,
    rollover: false,
    description: "Private relay, with no personal Google account linking.",
  },
  {
    id: "builder-monthly",
    kind: "subscription",
    name: "Builder Monthly",
    tokens: 2000,
    standard: 1699,
    promo: 1399,
    bonus: 500,
    rollover: true,
    description:
      "Higher concurrency and up to one monthly allowance in rollover.",
  },
  {
    id: "pro-monthly",
    kind: "subscription",
    name: "Pro Monthly",
    tokens: 4000,
    standard: 2999,
    promo: 2499,
    bonus: 1000,
    rollover: true,
    description:
      "Priority within the relay, with cached context billed at a lower rate.",
  },
  {
    id: "studio-monthly",
    kind: "subscription",
    name: "Studio Monthly",
    tokens: 10000,
    standard: 6999,
    promo: 5499,
    bonus: 2500,
    rollover: true,
    description: "Highest concurrency and up to five device keys.",
  },
] as const;
export type Plan = (typeof plans)[number];
export type BillingModel = Plan["kind"];
export function promoActive(enabled: boolean, now = Date.now()) {
  return enabled && now <= Date.parse(PROMO_END_ISO);
}
export function findPlan(id: string, kind?: BillingModel) {
  return plans.find((p) => p.id === id && (!kind || p.kind === kind));
}
export const usd = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    cents / 100,
  );
