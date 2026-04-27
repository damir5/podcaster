import { dirname, fromFileUrl, join } from "jsr:@std/path";

const DEFAULT_BUCKET = "podcaster";
const DEFAULT_ACCOUNT_ID = "0b456d065e7e7fbf548c1814a63c25fb";
const EMPTY_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

const CLI_DIR = dirname(dirname(fromFileUrl(import.meta.url)));
const PROJECT_DIR = dirname(CLI_DIR);

let envLoaded = false;

export class R2NotFoundError extends Error {
  constructor(key: string) {
    super(`R2 object not found: ${key}`);
    this.name = "R2NotFoundError";
  }
}

interface R2Config {
  accountId: string;
  bucket: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  apiToken?: string;
  endpoint: string;
}

async function loadLocalEnv() {
  if (envLoaded) return;
  envLoaded = true;

  for (
    const path of [
      join(PROJECT_DIR, ".env"),
      join(CLI_DIR, ".env"),
      join(Deno.cwd(), ".env"),
    ]
  ) {
    await loadEnvFile(path);
  }
}

async function loadEnvFile(path: string) {
  let text: string;
  try {
    text = await Deno.readTextFile(path);
  } catch {
    return;
  }

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) continue;

    const [, key, rawValue] = match;
    if (Deno.env.get(key) !== undefined) continue;
    Deno.env.set(key, parseEnvValue(rawValue.trim()));
  }
}

function parseEnvValue(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  const hash = value.indexOf(" #");
  return hash === -1 ? value : value.slice(0, hash).trimEnd();
}

async function config(): Promise<R2Config> {
  await loadLocalEnv();

  const accessKeyId = Deno.env.get("R2_ACCESS_KEY_ID") ??
    Deno.env.get("AWS_ACCESS_KEY_ID");
  const secretAccessKey = Deno.env.get("R2_SECRET_ACCESS_KEY") ??
    Deno.env.get("AWS_SECRET_ACCESS_KEY");
  const accountId = Deno.env.get("R2_ACCOUNT_ID") ??
    Deno.env.get("CLOUDFLARE_ACCOUNT_ID") ??
    DEFAULT_ACCOUNT_ID;
  const bucket = Deno.env.get("R2_BUCKET") ?? DEFAULT_BUCKET;
  const apiToken = Deno.env.get("CLOUDFLARE_API_TOKEN");
  const endpoint = Deno.env.get("R2_ENDPOINT") ??
    `https://${accountId}.r2.cloudflarestorage.com`;

  if ((!accessKeyId || !secretAccessKey) && !apiToken) {
    throw new Error(
      "Missing R2 credentials. Set R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY or CLOUDFLARE_API_TOKEN in podcaster/.env or the process environment.",
    );
  }

  return {
    accountId,
    bucket,
    accessKeyId,
    secretAccessKey,
    apiToken,
    endpoint,
  };
}

function encodeKey(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/");
}

function toHex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return [...view].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === "string"
    ? new TextEncoder().encode(data)
    : data;
  return toHex(
    await crypto.subtle.digest(
      "SHA-256",
      bytes as unknown as BufferSource,
    ),
  );
}

async function hmac(key: Uint8Array, data: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    key as unknown as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    cryptoKey,
    new TextEncoder().encode(data),
  );
  return new Uint8Array(signature);
}

async function signingKey(secret: string, date: string): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const kDate = await hmac(encoder.encode(`AWS4${secret}`), date);
  const kRegion = await hmac(kDate, "auto");
  const kService = await hmac(kRegion, "s3");
  return await hmac(kService, "aws4_request");
}

function amzDate(now = new Date()): { long: string; short: string } {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { long: iso, short: iso.slice(0, 8) };
}

async function requestS3(
  method: "GET" | "PUT" | "DELETE",
  key: string,
  opts: { body?: Uint8Array | string; contentType?: string } = {},
): Promise<Response> {
  const cfg = await config();
  if (!cfg.accessKeyId || !cfg.secretAccessKey) {
    throw new Error("Missing R2 S3 credentials");
  }

  const body = opts.body;
  const payloadHash = body === undefined ? EMPTY_SHA256 : await sha256(body);
  const dates = amzDate();
  const url = new URL(`${cfg.endpoint}/${cfg.bucket}/${encodeKey(key)}`);

  const headers = new Headers();
  headers.set("host", url.host);
  headers.set("x-amz-content-sha256", payloadHash);
  headers.set("x-amz-date", dates.long);
  if (opts.contentType) headers.set("content-type", opts.contentType);

  const signedHeaderNames = [...headers.keys()].sort();
  const canonicalHeaders = signedHeaderNames.map((name) =>
    `${name}:${headers.get(name)?.trim() ?? ""}\n`
  ).join("");
  const signedHeaders = signedHeaderNames.join(";");
  const canonicalRequest = [
    method,
    url.pathname,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const credentialScope = `${dates.short}/auto/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    dates.long,
    credentialScope,
    await sha256(canonicalRequest),
  ].join("\n");
  const signature = toHex(
    await hmac(
      await signingKey(cfg.secretAccessKey, dates.short),
      stringToSign,
    ),
  );

  headers.set(
    "authorization",
    `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  );

  return await fetch(url, {
    method,
    headers,
    body,
  });
}

async function requestApi(
  method: "GET" | "PUT" | "DELETE",
  key: string,
  opts: { body?: Uint8Array | string; contentType?: string } = {},
): Promise<Response> {
  const cfg = await config();
  if (!cfg.apiToken) {
    throw new Error("Missing CLOUDFLARE_API_TOKEN");
  }

  const url = new URL(
    `https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/r2/buckets/${cfg.bucket}/objects/${
      encodeKey(key)
    }`,
  );
  const headers = new Headers({
    authorization: `Bearer ${cfg.apiToken}`,
  });
  if (opts.contentType) headers.set("content-type", opts.contentType);

  return await fetch(url, {
    method,
    headers,
    body: opts.body,
  });
}

async function request(
  method: "GET" | "PUT" | "DELETE",
  key: string,
  opts: { body?: Uint8Array | string; contentType?: string } = {},
): Promise<Response> {
  const cfg = await config();
  if (cfg.accessKeyId && cfg.secretAccessKey) {
    return await requestS3(method, key, opts);
  }
  return await requestApi(method, key, opts);
}

async function ensureOk(response: Response, key: string) {
  if (response.ok) return;
  if (response.status === 404) throw new R2NotFoundError(key);

  const message = await response.text();
  throw new Error(
    `R2 ${response.status} ${response.statusText} for ${key}: ${
      message.trim() || "empty response"
    }`,
  );
}

export async function r2Put(key: string, filePath: string): Promise<void> {
  const body = await Deno.readFile(filePath);
  const response = await request("PUT", key, { body });
  await ensureOk(response, key);
}

export async function r2PutBody(
  key: string,
  body: string,
  contentType: string,
): Promise<void> {
  const response = await request("PUT", key, { body, contentType });
  await ensureOk(response, key);
}

export async function r2Get(key: string): Promise<string> {
  const response = await request("GET", key);
  await ensureOk(response, key);
  return await response.text();
}

export async function r2Delete(key: string): Promise<void> {
  const response = await request("DELETE", key);
  await ensureOk(response, key);
}
