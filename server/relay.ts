import type { Express } from "express";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { endpoint, HttpError } from "./http.ts";
import { digest, now, type Store } from "./store.ts";

type Usage = {
  promptTokenCount?: number;
  cachedContentTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  totalTokenCount?: number;
};
export function cost(usage: Usage, weight: number) {
  const input = usage.promptTokenCount ?? 0,
    cached = Math.min(input, usage.cachedContentTokenCount ?? 0);
  const output =
    (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0);
  return Math.max(
    1,
    Math.ceil(((input - cached + cached * 0.25 + output) * weight) / 1000),
  );
}
export function relay(
  app: Express,
  store: Store,
  apiKey: string | undefined,
  models: Map<string, number>,
) {
  const running = new Map<string, number>();
  let total = 0;
  app.post(
    /^\/v1beta\/models\/([a-zA-Z0-9.-]+):streamGenerateContent$/,
    endpoint(async (req, res) => {
      const raw = req.get("x-goog-api-key") ?? "";
      if (!/^gx_live_[\w-]{43}$/.test(raw))
        throw new HttpError(401, "A relay key is required.");
      const key = store.get<{ id: string; userId: string }>(
        "SELECT id,userId FROM relay_tokens WHERE keyHash=? AND revokedAt IS NULL",
        digest(raw),
      );
      if (!key) throw new HttpError(401, "Relay key has been revoked.");
      const model = req.params[0] ?? "",
        weight = models.get(String(model));
      if (!apiKey || !weight)
        throw new HttpError(400, "This model is not enabled on the relay.");
      const sub = store.subscription(key.userId),
        tier =
          sub?.status === "active" && sub.currentPeriodEnd > now()
            ? sub.planId
            : "";
      const concurrency =
        tier === "studio-monthly"
          ? 6
          : tier === "pro-monthly"
            ? 4
            : tier === "builder-monthly"
              ? 2
              : 1;
      const userRunning = running.get(key.userId) ?? 0;
      if (userRunning >= concurrency || total >= (concurrency >= 4 ? 32 : 28))
        throw new HttpError(429, "The relay is busy. Retry shortly.");
      if (
        !req.body ||
        !Array.isArray(req.body.contents) ||
        req.body.contents.length > 100 ||
        Object.keys(req.body).some(
          (x) =>
            ![
              "contents",
              "systemInstruction",
              "tools",
              "toolConfig",
              "generationConfig",
              "safetySettings",
            ].includes(x),
        )
      )
        throw new HttpError(400, "Unsupported relay request.");
      const body = {
        ...req.body,
        generationConfig: {
          ...req.body.generationConfig,
          candidateCount: 1,
          maxOutputTokens: 4096,
        },
      };
      // Model-specific thinking budgets may count against maxOutputTokens.
      const reserveOutput = 66_000;
      total++;
      running.set(key.userId, userRunning + 1);
      const abort = AbortSignal.timeout(120_000),
        client = new AbortController();
      res.once("close", () => client.abort());
      const headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      };
      const request = (operation: string, payload: unknown) =>
        fetch(
          "https://generativelanguage.googleapis.com/v1beta/models/" +
            model +
            ":" +
            operation,
          {
            method: "POST",
            headers,
            body: JSON.stringify(payload),
            signal: AbortSignal.any([abort, client.signal]),
          },
        );
      const reference = randomUUID();
      let held: ReturnType<Store["reserve"]>,
        meter: Usage | undefined,
        upstreamAccepted = false;
      try {
        const count = await request("countTokens", {
          generateContentRequest: { ...body, model: "models/" + model },
        });
        if (!count.ok)
          throw new HttpError(
            count.status === 429 ? 429 : 502,
            "The model could not count this request.",
          );
        const input = Number(
          ((await count.json()) as { totalTokens?: number }).totalTokens,
        );
        if (!Number.isSafeInteger(input) || input < 0 || input > 200_000)
          throw new HttpError(413, "Relay context exceeds the request budget.");
        const allowance = Math.ceil(((input + reserveOutput) * weight) / 1000);
        // Recheck both the key and available credits after the upstream count.
        if (
          !store.get(
            "SELECT id FROM relay_tokens WHERE id=? AND revokedAt IS NULL",
            key.id,
          )
        )
          throw new HttpError(401, "Relay key revoked.");
        held = store.reserve(key.userId, allowance, reference);
        if (!held)
          throw new HttpError(
            402,
            `This turn needs a temporary hold of ${allowance} Privacy Tokens. Unused credits are returned.`,
          );
        const upstream = await request("streamGenerateContent?alt=sse", body);
        if (!upstream.ok || !upstream.body)
          throw new HttpError(
            upstream.status === 429 ? 429 : 502,
            "The upstream model could not start streaming.",
          );
        upstreamAccepted = true;
        store.run(
          "UPDATE relay_tokens SET lastUsedAt=? WHERE id=?",
          now(),
          key.id,
        );
        res.set({
          "Content-Type": "text/event-stream; charset=utf-8",
          "X-Accel-Buffering": "no",
        });
        const reader = upstream.body.getReader(),
          decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          if (!res.write(chunk.value))
            await once(res, "drain", {
              signal: AbortSignal.any([abort, client.signal]),
            });
          buffer += decoder.decode(chunk.value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines)
            if (line.startsWith("data: ")) {
              try {
                const meta = (
                  JSON.parse(line.slice(6)) as { usageMetadata?: Usage }
                ).usageMetadata;
                if (meta) meter = meta;
              } catch {
                /* Ignore incomplete or non-JSON event data. */
              }
            }
          if (buffer.length > 20_000_000)
            throw new HttpError(502, "Relay upstream frame too large.");
        }
        res.end();
      } finally {
        if (held) {
          const actual = meter
            ? cost(meter, weight)
            : upstreamAccepted
              ? held.prepaid + held.subscription
              : 0;
          store.refund(key.userId, held, actual, reference);
        }
        total--;
        if ((running.get(key.userId) ?? 1) <= 1) running.delete(key.userId);
        else running.set(key.userId, (running.get(key.userId) ?? 1) - 1);
      }
    }),
  );
}
