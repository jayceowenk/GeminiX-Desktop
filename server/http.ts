import type { NextFunction, Request, Response } from "express";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type Handler = (req: Request, res: Response) => unknown;
export function endpoint(handler: Handler) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve()
      .then(() => handler(req, res))
      .catch(next);
  };
}

export function limit(requests: number, interval: number) {
  const clients = new Map<string, { count: number; until: number }>();
  let pruneAt = 0;
  return (req: Request, _res: Response, next: NextFunction) => {
    const time = Date.now();
    if (time >= pruneAt) {
      for (const [id, value] of clients)
        if (value.until <= time) clients.delete(id);
      pruneAt = time + interval;
    }
    const key = req.ip ?? "unknown";
    let value = clients.get(key);
    if (!value || value.until <= time) {
      if (clients.size >= 10000)
        return next(
          new HttpError(429, "Too many requests. Try again shortly."),
        );
      value = { count: 0, until: time + interval };
      clients.set(key, value);
    }
    if (++value.count > requests)
      return next(new HttpError(429, "Too many requests. Try again shortly."));
    next();
  };
}
