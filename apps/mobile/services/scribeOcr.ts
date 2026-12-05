import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";
import * as ImageManipulator from "expo-image-manipulator";

export const SCRIBE_URL_STORAGE_KEY = "@sehatkosh/scribe_server_url";
export const SCRIBE_KEY_STORAGE_KEY = "@sehatkosh/scribe_api_key";

export const DEFAULT_SCRIBE_URL = (
  process.env.EXPO_PUBLIC_SCRIBE_URL || "http://172.17.170.87:10001"
).replace(/\/+$/, "");

export const DEFAULT_SCRIBE_KEY = (
  process.env.EXPO_PUBLIC_SCRIBE_KEY || ""
).trim();

const SCRIBE_TIMEOUT_MS = 120_000;
const HEALTH_TIMEOUT_MS = 5_000;
const RETRY_BACKOFF_MS = [3_000, 6_000] as const;
const MAX_DIMENSION_STANDARD = 2048;
const MAX_DIMENSION_AGGRESSIVE = 1600;
const MIN_LEGIBLE_DIMENSION = 1200;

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
  | "network_error"
  | "unknown_error";

export class ScribeOcrError extends Error {
  code: ScribeErrorCode;
  status: number;
  retryable: boolean;

  constructor(
    message: string,
    code: ScribeErrorCode,
    status = 0,
    retryable = false
  ) {
    super(message);
    this.name = "ScribeOcrError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

export interface ScribeConfig {
  baseUrl: string;
  apiKey: string;
}

export interface ScribeHealthResult {
  ready: boolean;
  warmingUp: boolean;
  model?: string;
  message: string;
  latencyMs?: number;
}

export interface PreparedScribeImage {
  uri: string;
  name: string;
  type: "image/jpeg";
  width: number;
  height: number;
  sizeBytes: number;
}

export interface ScribeOcrResult {
  requestId: string;
  text: string;
  model: string;
  truncated: boolean;
  processingMs: number;
  imageSize?: { width: number; height: number } | number;
}

// ─── Config Getters & Setters ────────────────────────────────────────────────

function normalizeBaseUrl(rawUrl: string): string {
  let url = rawUrl.trim();
  if (!url) return DEFAULT_SCRIBE_URL;
  if (!/^https?:\/\//i.test(url)) {
    url = `http://${url}`;
  }
  return url.replace(/\/+$/, "");
}

export async function getScribeConfig(): Promise<ScribeConfig> {
  let baseUrl = DEFAULT_SCRIBE_URL;
  let apiKey = DEFAULT_SCRIBE_KEY;

  try {
    const [storedUrl, storedKey] = await Promise.all([
      AsyncStorage.getItem(SCRIBE_URL_STORAGE_KEY),
      AsyncStorage.getItem(SCRIBE_KEY_STORAGE_KEY),
    ]);
    if (storedUrl && storedUrl.trim().length > 0) {
      baseUrl = normalizeBaseUrl(storedUrl);
    }
    if (storedKey !== null && storedKey.trim().length > 0) {
      apiKey = storedKey.trim();
    }
  } catch (err) {
    console.warn("[scribeOcr] Failed to load Scribe config from storage:", err);
  }

  return { baseUrl, apiKey };
}

export async function setScribeConfig(
  rawUrl: string,
  rawApiKey: string
): Promise<ScribeConfig> {
  const baseUrl = normalizeBaseUrl(rawUrl);
  const apiKey = rawApiKey.trim();

  try {
    await Promise.all([
      AsyncStorage.setItem(SCRIBE_URL_STORAGE_KEY, baseUrl),
      apiKey
        ? AsyncStorage.setItem(SCRIBE_KEY_STORAGE_KEY, apiKey)
        : AsyncStorage.removeItem(SCRIBE_KEY_STORAGE_KEY),
    ]);
  } catch (err) {
    console.warn("[scribeOcr] Failed to persist Scribe config:", err);
  }

  return { baseUrl, apiKey };
}

export async function resetScribeConfig(): Promise<ScribeConfig> {
  try {
    await Promise.all([
      AsyncStorage.removeItem(SCRIBE_URL_STORAGE_KEY),
      AsyncStorage.removeItem(SCRIBE_KEY_STORAGE_KEY),
    ]);
  } catch (err) {
    console.warn("[scribeOcr] Failed to reset Scribe config:", err);
  }
  return { baseUrl: DEFAULT_SCRIBE_URL, apiKey: DEFAULT_SCRIBE_KEY };
}

export function getDefaultScribeUrl(): string {
  return DEFAULT_SCRIBE_URL;
}

// ─── Health Check ────────────────────────────────────────────────────────────

export async function checkScribeHealth(
  overrideUrl?: string
): Promise<ScribeHealthResult> {
  const config = await getScribeConfig();
  const baseUrl = overrideUrl ? normalizeBaseUrl(overrideUrl) : config.baseUrl;
  const start = Date.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);

  try {
    const res = await fetch(`${baseUrl}/health`, {
      method: "GET",
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);
    const latencyMs = Date.now() - start;

    let body: Record<string, unknown> = {};
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      // Non-JSON response
    }

    if (res.status === 200 && body.model_ready === true) {
      const model =
        typeof body.model === "string" && body.model.trim()
          ? body.model
          : "Qwen3-VL";
      return {
        ready: true,
        warmingUp: false,
        model,
        message: `Scribe OCR Ready (${model})`,
        latencyMs,
      };
    }

    if (res.status === 503 || body.status === "degraded") {
      return {
        ready: false,
        warmingUp: true,
        model: typeof body.model === "string" ? body.model : undefined,
        message: "Scribe OCR model is loading (~30s)...",
        latencyMs,
      };
    }

    return {
      ready: false,
      warmingUp: false,
      message: `Scribe OCR returned HTTP ${res.status}`,
      latencyMs,
    };
  } catch {
    clearTimeout(timer);
    return {
      ready: false,
      warmingUp: false,
      message: "OCR service offline — check campus Wi-Fi or Tailscale",
      latencyMs: Date.now() - start,
    };
  }
}

// ─── Image Preparation ───────────────────────────────────────────────────────

async function getFileSizeBytes(uri: string): Promise<number> {
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists) {
    throw new ScribeOcrError(
      "Photo is empty or missing. Please retake a clear photo.",
      "empty_file",
      400,
      false
    );
  }
  const size = "size" in info && typeof info.size === "number" ? info.size : 0;
  if (size <= 0) {
    throw new ScribeOcrError(
      "Photo is empty or too small. Please retake a clear photo.",
      "empty_file",
      400,
      false
    );
  }
  return size;
}

export async function prepareImageForScribe(
  uri: string,
  aggressive = false
): Promise<PreparedScribeImage> {
  await getFileSizeBytes(uri);

  // Inspect natural dimensions without forcing upscale or distortion
  const probed = await ImageManipulator.manipulateAsync(uri, [], {
    compress: 1,
    format: ImageManipulator.SaveFormat.JPEG,
  });

  const maxTarget = aggressive
    ? Math.max(MAX_DIMENSION_AGGRESSIVE, MIN_LEGIBLE_DIMENSION)
    : MAX_DIMENSION_STANDARD;
  const compress = aggressive ? 0.65 : 0.85;

  const actions: ImageManipulator.Action[] = [];
  const longestSide = Math.max(probed.width, probed.height);
  if (longestSide > maxTarget) {
    if (probed.width >= probed.height) {
      actions.push({ resize: { width: maxTarget } });
    } else {
      actions.push({ resize: { height: maxTarget } });
    }
  }

  const manipulated =
    actions.length > 0
      ? await ImageManipulator.manipulateAsync(uri, actions, {
          compress,
          format: ImageManipulator.SaveFormat.JPEG,
        })
      : await ImageManipulator.manipulateAsync(uri, [], {
          compress,
          format: ImageManipulator.SaveFormat.JPEG,
        });

  const sizeBytes = await getFileSizeBytes(manipulated.uri);
  const rawName = uri.split("/").pop() || `scan-${Date.now()}.jpg`;
  const cleanName = /\.(jpe?g)$/i.test(rawName)
    ? rawName
    : `${rawName.replace(/\.[^.]+$/, "")}.jpg`;

  return {
    uri: manipulated.uri,
    name: cleanName,
    type: "image/jpeg",
    width: manipulated.width,
    height: manipulated.height,
    sizeBytes,
  };
}

// ─── Error Mapping & Retry Helpers ───────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function mapHttpError(
  status: number,
  body: Record<string, unknown> | null,
  rawText: string
): ScribeOcrError {
  const apiCode =
    typeof body?.error === "string"
      ? body.error
      : typeof body?.code === "string"
      ? body.code
      : "";
  const detail =
    typeof body?.detail === "string"
      ? body.detail
      : typeof body?.message === "string"
      ? body.message
      : rawText;

  if (
    status === 400 ||
    apiCode === "empty_file" ||
    apiCode === "image_too_small"
  ) {
    const code: ScribeErrorCode =
      apiCode === "image_too_small" ? "image_too_small" : "empty_file";
    return new ScribeOcrError(
      "Photo is empty or too small. Please retake a clear photo.",
      code,
      status,
      false
    );
  }

  if (status === 401 || apiCode === "unauthorized") {
    return new ScribeOcrError(
      "Invalid or missing Scribe API Key. Check Server Settings.",
      "unauthorized",
      401,
      false
    );
  }

  if (status === 413 || apiCode === "file_too_large") {
    return new ScribeOcrError(
      "Image exceeds 10 MB limit.",
      "file_too_large",
      413,
      false
    );
  }

  if (
    status === 415 ||
    apiCode === "invalid_image" ||
    apiCode === "unsupported_format"
  ) {
    return new ScribeOcrError(
      "Unsupported file format. Please select a valid photo or PDF.",
      apiCode === "unsupported_format" ? "unsupported_format" : "invalid_image",
      415,
      false
    );
  }

  if (status === 422) {
    return new ScribeOcrError(
      "Invalid request payload (missing image field).",
      "validation_error",
      422,
      false
    );
  }

  if (status === 502 || apiCode === "model_error") {
    return new ScribeOcrError(
      detail || "Scribe OCR model encountered an inference error.",
      "model_error",
      502,
      true
    );
  }

  if (status === 503 || apiCode === "model_unavailable") {
    return new ScribeOcrError(
      detail || "Scribe OCR model is warming up or busy.",
      "model_unavailable",
      503,
      true
    );
  }

  if (status === 504 || apiCode === "model_timeout") {
    return new ScribeOcrError(
      detail || "Scribe OCR model timed out while reading the document.",
      "model_timeout",
      504,
      true
    );
  }

  return new ScribeOcrError(
    detail || `Scribe OCR failed with HTTP ${status}`,
    "unknown_error",
    status,
    false
  );
}

class ScribeTimeoutError extends Error {
  constructor() {
    super("Scribe OCR request timed out.");
    this.name = "AbortError";
  }
}

/**
 * FileSystem.uploadAsync requires a local file:// URI. Normalizes bare paths
 * and copies content:// (Android SAF / picker) URIs into the cache directory.
 */
async function ensureFileUri(prepared: PreparedScribeImage): Promise<string> {
  const uri = prepared.uri;
  if (/^file:\/\//i.test(uri)) return uri;
  if (uri.startsWith("/")) return `file://${uri}`;

  if (/^content:\/\//i.test(uri) && FileSystem.cacheDirectory) {
    const target = `${FileSystem.cacheDirectory}scribe-upload-${Date.now()}.jpg`;
    await FileSystem.copyAsync({ from: uri, to: target });
    return target;
  }

  throw new ScribeOcrError(
    "Photo could not be read from device storage. Please retake the photo.",
    "invalid_image",
    415,
    false
  );
}

async function sendOcrRequest(
  baseUrl: string,
  apiKey: string,
  prepared: PreparedScribeImage
): Promise<ScribeOcrResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const fileUri = await ensureFileUri(prepared);

    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (apiKey) {
      headers["X-API-Key"] = apiKey;
    }

    // Native multipart upload — avoids RN fetch/FormData "Unsupported FormDataPart
    // implementation" on Android. Content-Type + boundary are generated natively.
    const uploadPromise = FileSystem.uploadAsync(`${baseUrl}/ocr`, fileUri, {
      httpMethod: "POST",
      uploadType: FileSystem.FileSystemUploadType.MULTIPART,
      fieldName: "image",
      mimeType: prepared.type,
      headers,
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new ScribeTimeoutError()), SCRIBE_TIMEOUT_MS);
    });

    const res = await Promise.race([uploadPromise, timeoutPromise]);
    if (timer) clearTimeout(timer);

    const rawText = typeof res.body === "string" ? res.body : "";
    let body: Record<string, unknown> | null = null;
    if (rawText) {
      try {
        body = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        // Non-JSON response
      }
    }

    const ok = res.status >= 200 && res.status < 300;
    if (!ok) {
      throw mapHttpError(res.status, body, rawText);
    }

    if (!body || typeof body.text !== "string") {
      throw new ScribeOcrError(
        "Unexpected Scribe OCR response format.",
        "model_error",
        res.status,
        true
      );
    }

    return {
      requestId:
        typeof body.request_id === "string"
          ? body.request_id
          : `scribe-${Date.now()}`,
      text: body.text,
      model: typeof body.model === "string" ? body.model : "Qwen3-VL",
      truncated: Boolean(body.truncated),
      processingMs:
        typeof body.processing_ms === "number" ? body.processing_ms : 0,
      imageSize: body.image_size as ScribeOcrResult["imageSize"],
    };
  } catch (err: unknown) {
    if (timer) clearTimeout(timer);
    if (err instanceof ScribeOcrError) {
      throw err;
    }
    const isAbort = (err as Error)?.name === "AbortError";
    throw new ScribeOcrError(
      isAbort
        ? `Scribe OCR request timed out after ${Math.round(SCRIBE_TIMEOUT_MS / 1000)}s.`
        : (err as Error)?.message ||
          "Network error connecting to Scribe OCR service.",
      isAbort ? "model_timeout" : "network_error",
      isAbort ? 504 : 0,
      true
    );
  }
}

// ─── Main OCR Client Entrypoint ──────────────────────────────────────────────

export async function recognizeImageWithScribe(
  uri: string
): Promise<ScribeOcrResult> {
  const { baseUrl, apiKey } = await getScribeConfig();
  let prepared = await prepareImageForScribe(uri, false);
  let hasRetried413 = false;

  for (let attempt = 0; attempt <= RETRY_BACKOFF_MS.length; attempt++) {
    try {
      return await sendOcrRequest(baseUrl, apiKey, prepared);
    } catch (err: unknown) {
      if (err instanceof ScribeOcrError) {
        // Automatic 413 recovery: re-compress aggressively once and resend
        if (err.code === "file_too_large" && !hasRetried413) {
          hasRetried413 = true;
          prepared = await prepareImageForScribe(uri, true);
          return await sendOcrRequest(baseUrl, apiKey, prepared);
        }

        if (err.retryable && attempt < RETRY_BACKOFF_MS.length) {
          await sleep(RETRY_BACKOFF_MS[attempt]);
          continue;
        }
      }
      throw err;
    }
  }

  throw new ScribeOcrError(
    "OCR service unreachable after retries.",
    "network_error",
    0,
    true
  );
}
