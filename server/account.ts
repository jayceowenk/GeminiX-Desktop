import type { Express, Request } from "express";
import { hash, compare } from "bcryptjs";
import { jwtVerify, SignJWT } from "jose";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  digest,
  now,
  secret,
  type Session,
  type Store,
  type User,
} from "./store.ts";
import { endpoint, HttpError, limit } from "./http.ts";

const email = z.string().trim().toLowerCase().max(254).email();
const password = z
  .string()
  .min(12)
  .max(72)
  .refine(
    (s) => Buffer.byteLength(s) <= 72,
    "Password must fit in 72 UTF-8 bytes",
  );
const login = z.object({
  email,
  password,
  deviceName: z.string().trim().min(1).max(80),
});
const refresh = z.object({ refreshToken: z.string().regex(/^[\w-]{43}$/) });
const relays = z.object({
  label: z.string().trim().min(1).max(64).default("GeminiX Desktop"),
  rotateId: z.string().uuid().optional(),
});
const SESSION_DURATION = 30 * 86400;

export function account(app: Express, store: Store, jwtKey: Uint8Array) {
  const dummyHash = hash(secret(), 12);
  const authRate = limit(15, 60_000);
  const authIssuer = "geminix-relay";
  const user = (id: string) =>
    store.get<User>("SELECT * FROM users WHERE id=?", id);
  const byEmail = (address: string) =>
    store.get<User>("SELECT * FROM users WHERE email=?", address);
  async function access(userId: string, sessionId: string) {
    return new SignJWT({ sid: sessionId })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer(authIssuer)
      .setAudience("geminix-desktop")
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(jwtKey);
  }
  async function authenticate(req: Request) {
    const raw = req.get("authorization")?.match(/^Bearer ([^\s]+)$/)?.[1];
    if (!raw) throw new HttpError(401, "Sign in to continue.");
    const { payload } = await jwtVerify(raw, jwtKey, {
      algorithms: ["HS256"],
      issuer: authIssuer,
      audience: "geminix-desktop",
    }).catch(() => {
      throw new HttpError(401, "Session expired. Sign in again.");
    });
    const session = store.get<Session>(
      "SELECT * FROM sessions WHERE id=? AND userId=? AND revokedAt IS NULL AND expiresAt>?",
      String(payload.sid),
      String(payload.sub),
      now(),
    );
    const current = session && user(session.userId);
    if (!session || !current) throw new HttpError(401, "Session revoked.");
    return { user: current, session };
  }
  async function createSession(userId: string, deviceName: string) {
    const id = randomUUID(),
      refreshToken = secret();
    store.run(
      "INSERT INTO sessions VALUES(?,?,?,?,?,NULL)",
      id,
      userId,
      digest(refreshToken),
      deviceName,
      now() + SESSION_DURATION,
    );
    return { accessToken: await access(userId, id), refreshToken };
  }
  function mint(userId: string, label: string, rotateId?: string) {
    const token = secret("gx_live_"),
      id = randomUUID();
    if (rotateId) {
      const revoked = store.run(
        "UPDATE relay_tokens SET revokedAt=? WHERE userId=? AND id=? AND revokedAt IS NULL",
        now(),
        userId,
        rotateId,
      );
      if (!revoked.changes) throw new HttpError(404, "Relay key not found.");
    }
    const studio = store.subscription(userId);
    const max =
      studio?.planId === "studio-monthly" &&
      studio.status === "active" &&
      studio.currentPeriodEnd > now()
        ? 5
        : 1;
    const active = store.get<{ count: number }>(
      "SELECT count(*) AS count FROM relay_tokens WHERE userId=? AND revokedAt IS NULL",
      userId,
    )!;
    if (active.count >= max)
      throw new HttpError(409, "Revoke an existing relay key or rotate it.");
    const keyPrefix = token.slice(0, 16);
    store.run(
      "INSERT INTO relay_tokens VALUES(?,?,?,?,?,NULL,NULL)",
      id,
      userId,
      keyPrefix,
      digest(token),
      label,
    );
    return { id, keyPrefix, token, label };
  }
  app.post(
    "/api/auth/register",
    authRate,
    endpoint(async (req, res) => {
      const data = login.parse(req.body),
        passwordHash = await hash(data.password, 12),
        id = randomUUID();
      store.write(() => {
        if (byEmail(data.email))
          throw new HttpError(409, "This email is already registered.");
        store.run(
          "INSERT INTO users VALUES(?,?,?,NULL,?,?)",
          id,
          data.email,
          passwordHash,
          now(),
          now(),
        );
        store.run("INSERT INTO wallets(userId) VALUES(?)", id);
      });
      res.status(201).json(await createSession(id, data.deviceName));
    }),
  );
  app.post(
    "/api/auth/login",
    authRate,
    endpoint(async (req, res) => {
      const data = login.parse(req.body),
        current = byEmail(data.email);
      if (
        !(await compare(
          data.password,
          current?.passwordHash ?? (await dummyHash),
        )) ||
        !current
      )
        throw new HttpError(401, "Incorrect email or password.");
      res.json(await createSession(current.id, data.deviceName));
    }),
  );
  app.post(
    "/api/auth/refresh",
    authRate,
    endpoint(async (req, res) => {
      const old = digest(refresh.parse(req.body).refreshToken),
        refreshToken = secret();
      const session = store.write(() => {
        const active = store.get<Session>(
          "SELECT * FROM sessions WHERE refreshTokenHash=? AND revokedAt IS NULL AND expiresAt>?",
          old,
          now(),
        );
        if (!active) throw new HttpError(401, "Sign in again.");
        store.run(
          "UPDATE sessions SET refreshTokenHash=?,expiresAt=? WHERE id=?",
          digest(refreshToken),
          now() + SESSION_DURATION,
          active.id,
        );
        return active;
      });
      res.json({
        accessToken: await access(session.userId, session.id),
        refreshToken,
      });
    }),
  );
  app.post(
    "/api/auth/logout",
    endpoint(async (req, res) => {
      const { session } = await authenticate(req);
      store.run(
        "UPDATE sessions SET revokedAt=? WHERE id=?",
        now(),
        session.id,
      );
      res.sendStatus(204);
    }),
  );
  app.get(
    "/api/account/me",
    endpoint(async (req, res) => {
      const { user: current } = await authenticate(req),
        row = await store.accountWallet(current.id);
      if (!row) throw new HttpError(500, "Wallet unavailable.");
      const { prepaidBalance, subscriptionBalance } = row;
      res.json({
        email: current.email,
        wallet: {
          prepaidBalance,
          subscriptionBalance,
          totalBalance: prepaidBalance + subscriptionBalance,
        },
        subscription: store.subscription(current.id) ?? null,
        canManageBilling: !!current.stripeCustomerId,
        tokens: store.all(
          "SELECT id,keyPrefix,label,lastUsedAt FROM relay_tokens WHERE userId=? AND revokedAt IS NULL ORDER BY rowid",
          current.id,
        ),
      });
    }),
  );
  app.post(
    "/api/account/tokens",
    endpoint(async (req, res) => {
      const { user: current } = await authenticate(req),
        data = relays.parse(req.body);
      res
        .status(201)
        .json(store.write(() => mint(current.id, data.label, data.rotateId)));
    }),
  );
  app.delete(
    "/api/account/tokens/:id",
    endpoint(async (req, res) => {
      const { user: current } = await authenticate(req);
      const id = z.string().uuid().parse(req.params.id);
      if (
        !store.run(
          "UPDATE relay_tokens SET revokedAt=? WHERE id=? AND userId=? AND revokedAt IS NULL",
          now(),
          id,
          current.id,
        ).changes
      )
        throw new HttpError(404, "Relay key not found.");
      res.sendStatus(204);
    }),
  );
  app.patch(
    "/api/account/password",
    authRate,
    endpoint(async (req, res) => {
      const { user: current, session } = await authenticate(req);
      const data = z
        .object({
          currentPassword: password,
          newPassword: password,
          revokeOthers: z.boolean().default(true),
        })
        .parse(req.body);
      if (!(await compare(data.currentPassword, current.passwordHash)))
        throw new HttpError(401, "Current password is incorrect.");
      const updated = await hash(data.newPassword, 12);
      store.write(() => {
        if (
          !store.run(
            "UPDATE users SET passwordHash=?,updatedAt=? WHERE id=? AND passwordHash=?",
            updated,
            now(),
            current.id,
            current.passwordHash,
          ).changes
        )
          throw new HttpError(409, "Password was already changed.");
        if (data.revokeOthers)
          store.run(
            "UPDATE sessions SET revokedAt=? WHERE userId=? AND id<>? AND revokedAt IS NULL",
            now(),
            current.id,
            session.id,
          );
      });
      res.sendStatus(204);
    }),
  );
  return { authenticate, mint, user };
}
export type Account = ReturnType<typeof account>;
