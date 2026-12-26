import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { eq } from "drizzle-orm";
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
const wallets = sqliteTable("wallets", {
  userId: text().primaryKey(),
  prepaidBalance: integer().notNull(),
  subscriptionBalance: integer().notNull(),
});

export type Bucket = "prepaid" | "subscription";
export type User = {
  id: string;
  email: string;
  passwordHash: string;
  stripeCustomerId: string | null;
};
export type Session = {
  id: string;
  userId: string;
  deviceName: string;
  expiresAt: number;
};
export type Wallet = { prepaidBalance: number; subscriptionBalance: number };
export type Subscription = {
  stripeSubscriptionId: string;
  planId: string;
  status: string;
  currentPeriodStart: number;
  currentPeriodEnd: number;
  cancelAtPeriodEnd: number;
};
export type Checkout = {
  id: string;
  userId: string;
  priceId: string;
  planId: string;
  bonus: number;
  fulfilledAt: number | null;
  claimedAt: number | null;
  expiresAt: number;
};
export const now = () => Math.floor(Date.now() / 1000);
export const secret = (prefix = "") =>
  prefix + randomBytes(32).toString("base64url");
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export function store(location: string) {
  const db = new DatabaseSync(location);
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  const orm = drizzle(async (query, params, method) => {
    const statement = db.prepare(query);
    statement.setReturnArrays(true);
    if (method === "run") {
      statement.run(...params);
      return { rows: [] };
    }
    if (method === "get")
      return { rows: statement.get(...params) as unknown as unknown[] };
    return { rows: statement.all(...params) };
  });
  const accountWallet = (id: string) =>
    orm.select().from(wallets).where(eq(wallets.userId, id)).get();
  const get = <T>(query: string, ...params: SQLInputValue[]) =>
    db.prepare(query).get(...params) as T | undefined;
  const all = <T>(query: string, ...params: SQLInputValue[]) =>
    db.prepare(query).all(...params) as T[];
  const run = (query: string, ...params: SQLInputValue[]) =>
    db.prepare(query).run(...params);
  function write<T>(action: () => T): T {
    db.exec("BEGIN IMMEDIATE");
    try {
      const value = action();
      db.exec("COMMIT");
      return value;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  const wallet = (id: string) =>
    get<Wallet>(
      "SELECT prepaidBalance,subscriptionBalance FROM wallets WHERE userId=?",
      id,
    )!;
  const subscription = (id: string) =>
    get<Subscription>(
      "SELECT * FROM subscriptions WHERE userId=? ORDER BY (status='active') DESC,currentPeriodStart DESC LIMIT 1",
      id,
    );
  function credit(
    id: string,
    bucket: Bucket,
    delta: number,
    reason: string,
    reference: string,
  ) {
    if (!delta) return;
    const result = run(
      "INSERT INTO token_ledger VALUES(?,?,?,?,?,?,?) ON CONFLICT(bucket,reason,referenceId) DO NOTHING",
      randomUUID(),
      id,
      bucket,
      delta,
      reason,
      reference,
      now(),
    );
    if (result.changes) {
      const field =
        bucket === "prepaid" ? "prepaidBalance" : "subscriptionBalance";
      run(`UPDATE wallets SET ${field}=${field}+? WHERE userId=?`, delta, id);
    }
  }
  function reserve(id: string, amount: number, reference: string) {
    return write(() => {
      const balance = wallet(id);
      if (balance.prepaidBalance + balance.subscriptionBalance < amount)
        return undefined;
      const monthly = Math.min(amount, balance.subscriptionBalance);
      const prepaid = amount - monthly;
      const period = subscription(id)?.currentPeriodStart;
      credit(id, "subscription", -monthly, "usage", reference);
      credit(id, "prepaid", -prepaid, "usage", reference);
      return { subscription: monthly, prepaid, period };
    });
  }
  function refund(
    id: string,
    held: Record<Bucket, number> & { period?: number },
    actual: number,
    reference: string,
  ) {
    write(() => {
      const restoredPrepaid = Math.min(
        held.prepaid,
        Math.max(0, held.prepaid + held.subscription - actual),
      );
      credit(id, "prepaid", restoredPrepaid, "refund", reference);
      const restoredSubscription = Math.max(
        0,
        held.subscription - Math.max(0, actual),
      );
      const current = subscription(id);
      if (
        current?.status !== "canceled" &&
        held.period === current?.currentPeriodStart
      )
        credit(id, "subscription", restoredSubscription, "refund", reference);
    });
  }
  return {
    db,
    get,
    all,
    run,
    write,
    wallet,
    accountWallet,
    subscription,
    credit,
    reserve,
    refund,
  };
}
export type Store = ReturnType<typeof store>;
