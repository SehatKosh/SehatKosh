/// <reference types="node" />
// Unit tests for the Scribe v1.1 job-queue OCR client (uploader + fetch are mocked).
// Runner: Node's built-in `node:test`, same harness as ocrStructurer.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runOcrJobCore, ScribeOcrError, OcrJobDeps, ScribeOcrResult } from "../scribeJob";

type Call = { method: string; url: string; headers: Record<string, string> };
type Reply = { status: number; body?: unknown; headers?: Record<string, string> };

const BASE = "http://scribe.test:10001";
const LEGACY: ScribeOcrResult = { requestId: "", text: "legacy text", model: "m", truncated: false, processingMs: 0 };

function job(status: string, extra: Record<string, unknown> = {}) {
  return { job_id: "j1", status, poll_url: "/ocr/jobs/j1", poll_after_s: 2, ...extra };
}

function setup(replies: Array<Reply | ((c: Call) => Reply | Promise<Reply>)>, apiKey = "k") {
  const calls: Call[] = [];
  let legacyCalls = 0;
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const call = { method: init.method || "GET", url, headers: (init.headers || {}) as Record<string, string> };
    calls.push(call);
    const next = replies.shift();
    if (!next) throw new Error(`unexpected request ${call.method} ${url}`);
    const r = typeof next === "function" ? await next(call) : next;
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: r.headers });
  }) as unknown as typeof fetch;
  const upload: OcrJobDeps["upload"] = async ({ url, file, headers }) => {
    assert.equal(file.uri, "file:///x.jpg");
    const call = { method: "POST", url, headers };
    calls.push(call);
    const next = replies.shift();
    if (!next) throw new Error(`unexpected upload ${url}`);
    const r = typeof next === "function" ? await next(call) : next;
    return { status: r.status, body: r.body === undefined ? "" : JSON.stringify(r.body), headers: r.headers ?? {} };
  };
  const deps: OcrJobDeps = {
    baseUrl: BASE,
    apiKey,
    fetchImpl,
    upload,
    waitScale: 0.001,
    prepare: async () => ({ uri: "file:///x.jpg", name: "x.jpg", type: "image/jpeg" }),
    legacy: async () => {
      legacyCalls++;
      return LEGACY;
    },
  };
  return { calls, deps, legacyCalls: () => legacyCalls };
}

test("202 then queued -> processing -> done returns result.text", async () => {
  const { calls, deps } = setup([
    { status: 202, body: job("queued", { position: 2, estimated_wait_s: 8 }) },
    { status: 200, body: job("processing") },
    { status: 200, body: job("done", { result: { text: "Panadol 500mg\nدن میں دو بار" } }) },
  ]);
  const progress: string[] = [];
  const r = await runOcrJobCore(deps, { onProgress: (t) => progress.push(t) });
  assert.equal(r.text, "Panadol 500mg\nدن میں دو بار");
  assert.deepEqual(calls.map((c) => `${c.method} ${c.url}`), [
    `POST ${BASE}/ocr/jobs`,
    `GET ${BASE}/ocr/jobs/j1`,
    `GET ${BASE}/ocr/jobs/j1`,
  ]);
  assert.deepEqual(progress, ["You're #2 in line (about 8s)", "Reading the prescription..."]);
});

test("429 waits Retry-After then resubmits", async () => {
  const { calls, deps } = setup([
    { status: 429, body: { error: { code: "queue_full", message: "full" } }, headers: { "Retry-After": "1" } },
    { status: 202, body: job("done", { result: { text: "ok" } }) },
  ]);
  const progress: string[] = [];
  const r = await runOcrJobCore(deps, { onProgress: (t) => progress.push(t) });
  assert.equal(r.text, "ok");
  assert.equal(calls.filter((c) => c.method === "POST").length, 2);
  assert.deepEqual(progress, ["Scanner is busy, retrying in 1s"]);
});

test("404 on submit falls back to legacy /ocr", async () => {
  const { deps, legacyCalls } = setup([{ status: 404 }]);
  const r = await runOcrJobCore(deps);
  assert.equal(r.text, "legacy text");
  assert.equal(legacyCalls(), 1);
});

test("failed model_timeout retries once, then gives a plain error", async () => {
  const failed = { status: 200, body: job("failed", { error: { code: "model_timeout", message: "t" } }) };
  const { calls, deps } = setup([
    { status: 202, body: job("queued") },
    failed,
    { status: 202, body: job("queued") },
    failed,
  ]);
  await assert.rejects(runOcrJobCore(deps), (e: unknown) => {
    assert.ok(e instanceof ScribeOcrError);
    assert.equal(e.message, "Couldn't read this photo. Try a clearer, closer shot.");
    return true;
  });
  assert.equal(calls.filter((c) => c.method === "POST").length, 2);
});

test("401 does not retry", async () => {
  const { calls, deps } = setup([{ status: 401, body: { error: { code: "unauthorized", message: "bad" } } }]);
  await assert.rejects(runOcrJobCore(deps), (e: unknown) => {
    assert.ok(e instanceof ScribeOcrError);
    assert.equal(e.code, "unauthorized");
    assert.equal(e.message, "Scanner key is wrong. Check Server Connection settings.");
    return true;
  });
  assert.equal(calls.length, 1);
});

test("abort sends DELETE and throws aborted", async () => {
  const ctrl = new AbortController();
  const { calls, deps } = setup([
    { status: 202, body: job("queued", { poll_after_s: 1000 }) }, // long wait; abort lands during sleep
    { status: 200, body: job("cancelled") },
  ]);
  const p = runOcrJobCore(deps, {
    signal: ctrl.signal,
    onProgress: () => setTimeout(() => ctrl.abort(), 5),
  });
  await assert.rejects(p, (e: unknown) => e instanceof ScribeOcrError && e.code === "aborted");
  assert.deepEqual(calls.map((c) => `${c.method} ${c.url}`), [`POST ${BASE}/ocr/jobs`, `DELETE ${BASE}/ocr/jobs/j1`]);
});

test("missing key sends no X-API-Key header", async () => {
  const { calls, deps } = setup([{ status: 202, body: job("done", { result: { text: "ok" } }) }], "");
  await runOcrJobCore(deps);
  assert.ok(!("X-API-Key" in calls[0].headers));
  const withKey = setup([{ status: 202, body: job("done", { result: { text: "ok" } }) }], "secret");
  await runOcrJobCore(withKey.deps);
  assert.equal(withKey.calls[0].headers["X-API-Key"], "secret");
});

test("429 Retry-After header is read case-insensitively", async () => {
  const { calls, deps } = setup([
    { status: 429, headers: { "retry-after": "2" } },
    { status: 202, body: job("done", { result: { text: "ok" } }) },
  ]);
  const progress: string[] = [];
  await runOcrJobCore(deps, { onProgress: (t) => progress.push(t) });
  assert.equal(calls.filter((c) => c.method === "POST").length, 2);
  assert.deepEqual(progress, ["Scanner is busy, retrying in 2s"]);
});

test("413 resubmits compressed, then 405 falls back to legacy", async () => {
  const seen: boolean[] = [];
  const { deps, legacyCalls } = setup([{ status: 413 }, { status: 405 }]);
  const prep = deps.prepare;
  deps.prepare = async (c) => (seen.push(c), prep(c));
  const r = await runOcrJobCore(deps);
  assert.equal(r.text, "legacy text");
  assert.deepEqual(seen, [false, true]);
  assert.equal(legacyCalls(), 1);
});

test("upload rejection is treated as network error and retried", async () => {
  const { calls, deps } = setup([
    () => { throw new Error("upload failed"); },
    { status: 202, body: job("done", { result: { text: "ok" } }) },
  ]);
  const r = await runOcrJobCore(deps);
  assert.equal(r.text, "ok");
  assert.equal(calls.length, 2);
});
