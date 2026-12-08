// Scribe OCR v1.1 job-queue client. Pure module (no Expo/RN imports) so it can be
// unit-tested under node; scribeOcr.ts wires in config, image prep and the legacy path.

export type ScribeErrorCode =
  | "empty_file"
  | "image_too_small"
  | "unauthorized"
  | "file_too_large"
  | "invalid_image"
  | "unsupported_format"
  | "validation_error"
  | "model_error"
  | "model_unavailable"
  | "model_timeout"
  | "queue_full"
  | "network_error"
  | "aborted"
  | "unknown_error";

export class ScribeOcrError extends Error {
  code: ScribeErrorCode;
  status: number;
  retryable: boolean;

  constructor(message: string, code: ScribeErrorCode, status = 0, retryable = false) {
    super(message);
    this.name = "ScribeOcrError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

export interface ScribeOcrResult {
  requestId: string;
  text: string;
  model: string;
  truncated: boolean;
  processingMs: number;
  imageSize?: { width: number; height: number } | number;
}

export const MSG = {
  tooSmall: "That photo is too small or empty. Please retake it.",
  badKey: "Scanner key is wrong. Check Server Connection settings.",
  tooLarge: "Photo is too large.",
  unsupported: "That file type is not supported.",
  busy: "Scanner is busy. Retrying...",
  unreadable: "Couldn't read this photo. Try a clearer, closer shot.",
  failed: "The scanner couldn't finish reading this photo. Please try again.",
  offline: "OCR service offline (scanner not reachable)",
  tooSlow: "The scanner is taking too long. Please try again.",
  cancelled: "Scan cancelled.",
} as const;

export type OcrProgress =
  | { stage: "queued"; position: number; etaS: number }
  | { stage: "processing" }
  | { stage: "busy"; retryInS: number };

export function formatOcrProgress(p: OcrProgress): string {
  if (p.stage === "queued") {
    return `You're #${p.position} in line (about ${Math.max(0, Math.round(p.etaS))}s)`;
  }
  if (p.stage === "busy") return `Scanner is busy, retrying in ${Math.max(0, Math.round(p.retryInS))}s`;
  return "Reading the prescription...";
}

export interface RunOcrJobOptions {
  onProgress?: (text: string, progress: OcrProgress) => void;
  signal?: AbortSignal;
  maxWaitMs?: number;
}

export interface UploadFile {
  uri: string;
  name: string;
  type: string;
}

export interface UploadRequest {
  url: string;
  file: UploadFile;
  headers: Record<string, string>;
}

export interface UploadResponse {
  status: number;
  body: string;
  headers: Record<string, string>;
}

/** Multipart POST of `file` as field "image" (expo-file-system uploadAsync in the app). */
export type Uploader = (req: UploadRequest) => Promise<UploadResponse>;

export interface OcrJobDeps {
  baseUrl: string;
  apiKey: string;
  /** Returns the file to upload; `compressed` = second pass after a 413. */
  prepare: (compressed: boolean) => Promise<UploadFile>;
  /** Legacy single-shot POST /ocr (servers older than 1.1). */
  legacy: () => Promise<ScribeOcrResult>;
  /** Submit step (native multipart; RN fetch+FormData breaks on Android). */
  upload: Uploader;
  /** Polling and DELETE. */
  fetchImpl?: typeof fetch;
  /** Scale for server-provided waits (tests pass a tiny value). */
  waitScale?: number;
  now?: () => number;
}

const SUBMIT_TIMEOUT_MS = 60_000;
const POLL_TIMEOUT_MS = 15_000;
const CANCEL_TIMEOUT_MS = 5_000;
const NETWORK_BACKOFF_MS = [2_000, 5_000, 10_000];
const TRANSIENT_RETRY_DELAY_MS = 3_000;

type Json = Record<string, unknown>;

function apiError(body: Json | null): { code: string; message: string } {
  const e = body?.error;
  if (e && typeof e === "object") {
    const o = e as Json;
    return {
      code: typeof o.code === "string" ? o.code : "",
      message: typeof o.message === "string" ? o.message : "",
    };
  }
  return {
    code: typeof e === "string" ? e : typeof body?.code === "string" ? (body.code as string) : "",
    message: typeof body?.message === "string" ? (body.message as string) : "",
  };
}

/** Maps an HTTP error response to a plain user-facing ScribeOcrError (no codes/URLs). */
export function mapHttpError(status: number, body: Json | null): ScribeOcrError {
  const { code } = apiError(body);
  if (status === 400 || code === "empty_file" || code === "image_too_small") {
    return new ScribeOcrError(MSG.tooSmall, code === "image_too_small" ? "image_too_small" : "empty_file", status, false);
  }
  if (status === 401 || code === "unauthorized") {
    return new ScribeOcrError(MSG.badKey, "unauthorized", 401, false);
  }
  if (status === 413 || code === "file_too_large") {
    return new ScribeOcrError(MSG.tooLarge, "file_too_large", 413, false);
  }
  if (status === 415 || code === "invalid_image" || code === "unsupported_format") {
    return new ScribeOcrError(MSG.unsupported, code === "invalid_image" ? "invalid_image" : "unsupported_format", 415, false);
  }
  if (status === 422) return new ScribeOcrError(MSG.unsupported, "validation_error", 422, false);
  if (status === 429 || code === "queue_full") return new ScribeOcrError(MSG.busy, "queue_full", 429, true);
  if (status === 502 || code === "model_error") return new ScribeOcrError(MSG.failed, "model_error", status, true);
  if (status === 503 || code === "model_unavailable") return new ScribeOcrError(MSG.failed, "model_unavailable", status, true);
  if (status === 504 || code === "model_timeout") return new ScribeOcrError(MSG.unreadable, "model_timeout", status, true);
  return new ScribeOcrError(MSG.failed, "unknown_error", status, status >= 500);
}

function abortedError(): ScribeOcrError {
  return new ScribeOcrError(MSG.cancelled, "aborted", 0, false);
}

export function isAbortError(err: unknown): boolean {
  return err instanceof ScribeOcrError && err.code === "aborted";
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortedError());
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(abortedError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function parseText(text: string): Json | null {
  try {
    return text ? (JSON.parse(text) as Json) : null;
  } catch {
    return null;
  }
}

function headerValue(headers: Record<string, string> | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : headers[key];
}

async function parseBody(res: Response): Promise<Json | null> {
  try {
    const text = await res.text();
    return text ? (JSON.parse(text) as Json) : null;
  } catch {
    return null;
  }
}

/** Submits an image to POST /ocr/jobs, polls until terminal, returns result.text. */
export async function runOcrJobCore(deps: OcrJobDeps, opts: RunOcrJobOptions = {}): Promise<ScribeOcrResult> {
  const { onProgress, signal, maxWaitMs = 180_000 } = opts;
  const doFetch = deps.fetchImpl ?? fetch;
  const scale = deps.waitScale ?? 1;
  const now = deps.now ?? Date.now;
  const deadline = now() + maxWaitMs;
  const base = deps.baseUrl.replace(/\/+$/, "");
  const headers: Record<string, string> = { Accept: "application/json" };
  if (deps.apiKey.trim()) headers["X-API-Key"] = deps.apiKey.trim();

  const emit = (p: OcrProgress) => onProgress?.(formatOcrProgress(p), p);
  const remaining = () => deadline - now();

  // One short request; combines the caller's signal with a per-request timeout.
  const request = async (url: string, init: RequestInit, timeoutMs: number, useSignal = true): Promise<Response> => {
    if (useSignal && signal?.aborted) throw abortedError();
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    if (useSignal) signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => ctrl.abort(), Math.max(1, Math.min(timeoutMs, remaining())));
    try {
      return await doFetch(url, { ...init, signal: ctrl.signal });
    } catch (err) {
      if (useSignal && signal?.aborted) throw abortedError();
      throw err;
    } finally {
      clearTimeout(timer);
      if (useSignal) signal?.removeEventListener("abort", onAbort);
    }
  };

  // Native upload can't be aborted; race it against the caller's signal and a timeout.
  const submit = (file: UploadFile): Promise<UploadResponse> => {
    if (signal?.aborted) return Promise.reject(abortedError());
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        cleanup();
        reject(abortedError());
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("submit timeout"));
      }, Math.max(1, Math.min(SUBMIT_TIMEOUT_MS, remaining())));
      signal?.addEventListener("abort", onAbort, { once: true });
      deps.upload({ url: `${base}/ocr/jobs`, file, headers: { ...headers } }).then(
        (r) => {
          cleanup();
          resolve(r);
        },
        (e) => {
          cleanup();
          reject(e);
        }
      );
    });
  };

  const cancelJob = async (pollUrl: string) => {
    try {
      await request(pollUrl, { method: "DELETE", headers }, CANCEL_TIMEOUT_MS, false);
    } catch {
      // best effort
    }
  };

  let compressed = false;
  let networkAttempt = 0;
  let resubmittedAfter404 = false;
  const retriedFailures = new Set<string>();

  for (;;) {
    if (signal?.aborted) throw abortedError();
    if (remaining() <= 0) throw new ScribeOcrError(MSG.tooSlow, "model_timeout", 504, true);

    // ── Submit ────────────────────────────────────────────────────────────
    const file = await deps.prepare(compressed);
    let res: UploadResponse;
    try {
      res = await submit(file);
    } catch (err) {
      if (isAbortError(err)) throw err;
      const wait = NETWORK_BACKOFF_MS[networkAttempt++];
      if (wait === undefined || wait >= remaining()) {
        throw new ScribeOcrError(MSG.offline, "network_error", 0, true);
      }
      await sleep(wait * scale, signal);
      continue;
    }

    if (res.status === 404 || res.status === 405) {
      // Server is older than 1.1: use the legacy single POST /ocr unchanged.
      return deps.legacy();
    }

    const body = parseText(typeof res.body === "string" ? res.body : "");

    if (res.status === 429) {
      const ra = Number(headerValue(res.headers, "Retry-After"));
      const waitS = Number.isFinite(ra) && ra > 0 ? ra : 10;
      if (waitS * 1000 * scale >= remaining()) throw new ScribeOcrError(MSG.busy, "queue_full", 429, true);
      emit({ stage: "busy", retryInS: waitS });
      await sleep(waitS * 1000 * scale, signal);
      continue;
    }

    if (res.status === 413 && !compressed) {
      compressed = true;
      continue;
    }

    if (res.status < 200 || res.status >= 300 || !body || typeof body.poll_url !== "string") {
      throw mapHttpError(res.status, body);
    }

    networkAttempt = 0;
    const jobId = typeof body.job_id === "string" ? body.job_id : "";
    const pollUrl = `${base}${body.poll_url}`;
    let interval = typeof body.poll_after_s === "number" && body.poll_after_s > 0 ? body.poll_after_s : 2;
    let job: Json = body;

    // ── Poll ──────────────────────────────────────────────────────────────
    let resubmit = false;
    let retryDelayMs = 0;
    try {
      for (;;) {
        const status = typeof job.status === "string" ? job.status : "";
        if (status === "queued") {
          emit({
            stage: "queued",
            position: typeof job.position === "number" ? job.position : 1,
            etaS: typeof job.estimated_wait_s === "number" ? job.estimated_wait_s : 0,
          });
        } else if (status === "processing") {
          emit({ stage: "processing" });
        } else if (status === "done") {
          const result = (job.result ?? {}) as Json;
          if (typeof result.text !== "string") throw new ScribeOcrError(MSG.failed, "model_error", 200, true);
          if (jobId) console.log(`[scribeOcr] job ${jobId} done`);
          return {
            requestId: jobId,
            text: result.text,
            model: typeof result.model === "string" ? result.model : "Qwen3-VL",
            truncated: Boolean(result.truncated),
            processingMs: typeof result.processing_ms === "number" ? result.processing_ms : 0,
          };
        } else if (status === "cancelled") {
          throw new ScribeOcrError(MSG.failed, "unknown_error", 0, true);
        } else if (status === "failed") {
          const { code } = apiError(job);
          if (jobId) console.log(`[scribeOcr] job ${jobId} failed: ${code || "unknown"}`);
          const transient = ["queue_timeout", "model_unavailable", "server_shutdown"].includes(code);
          if (!retriedFailures.has(code)) {
            retriedFailures.add(code);
            resubmit = true;
            retryDelayMs = transient ? TRANSIENT_RETRY_DELAY_MS : 0;
            break;
          }
          if (code === "model_timeout") throw new ScribeOcrError(MSG.unreadable, "model_timeout", 504, false);
          throw new ScribeOcrError(MSG.failed, transient ? "model_unavailable" : "model_error", 0, true);
        }

        if (interval * 1000 * scale >= remaining()) {
          await cancelJob(pollUrl);
          throw new ScribeOcrError(MSG.tooSlow, "model_timeout", 504, true);
        }
        await sleep(interval * 1000 * scale, signal);

        let r: Response;
        try {
          r = await request(pollUrl, { method: "GET", headers }, POLL_TIMEOUT_MS);
        } catch (err) {
          if (isAbortError(err)) throw err;
          continue; // brief network blip: keep polling
        }
        const next = await parseBody(r);
        if (r.status === 404) {
          if (resubmittedAfter404) throw new ScribeOcrError(MSG.failed, "unknown_error", 404, true);
          resubmittedAfter404 = true;
          resubmit = true;
          break;
        }
        if (r.status === 401) throw mapHttpError(401, next);
        if (r.status < 200 || r.status >= 300 || !next) continue; // transient server hiccup
        job = next;
        if (typeof next.poll_after_s === "number" && next.poll_after_s > 0) interval = next.poll_after_s;
      }
    } catch (err) {
      if (isAbortError(err)) await cancelJob(pollUrl);
      throw err;
    }

    if (resubmit) {
      if (retryDelayMs) await sleep(Math.min(retryDelayMs * scale, Math.max(0, remaining())), signal);
      continue;
    }
  }
}
