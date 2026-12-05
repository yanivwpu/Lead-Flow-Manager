import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";
import type { RequestHandler, Response } from "express";
import { canUseMobileDiagnostics } from "./mobileDiagnosticsAccess";

type Timing = {
  start: number;
  auth?: number;
  poolWait: number;
  queryElapsed: number;
  queryPoolWait: number;
  enrichment: number;
};
const timings = new AsyncLocalStorage<Timing>();
const MAX_CONCURRENT = 4;
const MAX_PER_MINUTE = 60;
let active = 0;
let minute = -1;
let admitted = 0;

export const startInboxRequestTiming: RequestHandler = (req, res, next) => {
  if (process.env.MOBILE_DIAGNOSTICS_ENABLED !== "1" || req.method !== "GET" ||
      (req.path !== "/api/inbox" && req.path !== "/api/inbox/rows") || req.get("X-CRM-Diagnostics") !== "1" ||
      !canUseMobileDiagnostics(req)) {
    return next();
  }
  const nowMinute = Math.floor(Date.now() / 60_000);
  if (nowMinute !== minute) {
    minute = nowMinute;
    admitted = 0;
  }
  if (active >= MAX_CONCURRENT || admitted >= MAX_PER_MINUTE) return next();
  active++;
  admitted++;
  const done = () => {
    res.off("close", done);
    res.off("finish", done);
    active--;
  };
  res.once("close", done);
  res.once("finish", done);
  timings.run({ start: performance.now(), poolWait: 0, queryElapsed: 0, queryPoolWait: 0, enrichment: 0 }, next);
};

export function markInboxAuthorized() {
  const timing = timings.getStore();
  if (timing) timing.auth = performance.now() - timing.start;
}

export function startInboxPoolWait() {
  const timing = timings.getStore();
  if (!timing) return;
  const start = performance.now();
  return () => { timing.poolWait += performance.now() - start; };
}

export async function timeInboxSql<T>(query: PromiseLike<T>): Promise<T> {
  const timing = timings.getStore();
  if (!timing) return query;
  const start = performance.now();
  const poolBefore = timing.poolWait;
  try {
    return await query;
  } finally {
    timing.queryElapsed += performance.now() - start;
    timing.queryPoolWait += timing.poolWait - poolBefore;
  }
}

export async function timeInboxEnrichment<T>(enrich: () => Promise<T>): Promise<T> {
  const timing = timings.getStore();
  if (!timing) return enrich();
  const start = performance.now();
  const queryBefore = timing.queryElapsed;
  try {
    return await enrich();
  } finally {
    timing.enrichment += Math.max(0, performance.now() - start - (timing.queryElapsed - queryBefore));
  }
}

export function sendTimedInboxJson(res: Response, data: unknown) {
  const timing = timings.getStore();
  if (!timing || timing.auth === undefined) return res.json(data);
  const start = performance.now();
  // Express performs JSON serialization inside json(), before it calls send().
  const send = res.send;
  res.send = function (this: Response, body?: unknown) {
    this.send = send;
    const metrics = {
      auth: timing.auth ?? 0,
      pool: timing.poolWait,
      sql: Math.max(0, timing.queryElapsed - timing.queryPoolWait),
      enrich: timing.enrichment,
      json: performance.now() - start,
    };
    this.set("Cache-Control", "private, no-store");
    this.append("Server-Timing", Object.entries(metrics)
      .map(([key, ms]) => `crm_${key};dur=${Math.min(60_000, Math.round(ms / 5) * 5)}`).join(", "));
    return send.call(this, body);
  };
  try {
    return res.json(data);
  } finally {
    res.send = send;
  }
}
