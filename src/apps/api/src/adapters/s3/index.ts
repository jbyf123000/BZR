import { createHash, createHmac } from "node:crypto";
import config from "../../config/index.js";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;
export type AllowedImageType = keyof typeof ALLOWED_IMAGE_TYPES;

const PREVIEW_PATH_PREFIX = "/api/chat/attachments/";
const PRESIGN_EXPIRES_SECONDS = 3600;

export interface ChatObjectStore {
  configured: boolean;
  putObject(input: {
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<void>;
  getObject(
    key: string,
  ): Promise<{ body: Buffer; contentType: string } | null>;
  browserUrl(key: string, attachmentId: string): string;
  modelUrl(key: string): Promise<string>;
}

export function isS3Configured(): boolean {
  return (
    config.S3_ENDPOINT.length > 0 &&
    config.S3_BUCKET.length > 0 &&
    config.S3_ACCESS_KEY.length > 0 &&
    config.S3_SECRET_KEY.length > 0
  );
}

export function isAllowedImageType(value: string): value is AllowedImageType {
  return value === "image/jpeg" || value === "image/png" || value === "image/webp";
}

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function canonicalPath(pathname: string): string {
  if (pathname.length === 0) return "/";
  return pathname
    .split("/")
    .map((segment) => encodeRfc3986(segment))
    .join("/");
}

function canonicalQuery(params: Record<string, string>): string {
  return Object.keys(params)
    .sort()
    .map((key) => `${encodeRfc3986(key)}=${encodeRfc3986(params[key]!)}`)
    .join("&");
}

function signingKey(secret: string, dateStamp: string, region: string): Buffer {
  const kDate = hmac(`AWS4${secret}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, "s3");
  return hmac(kService, "aws4_request");
}

function amzTimestamps(now: Date): { amzDate: string; dateStamp: string } {
  const stamp = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: stamp, dateStamp: stamp.slice(0, 8) };
}

function objectLocation(key: string): { url: URL; canonicalUri: string } {
  const endpoint = config.S3_ENDPOINT.replace(/\/+$/, "");
  const bucket = config.S3_BUCKET;
  if (config.S3_FORCE_PATH_STYLE) {
    const url = new URL(`${endpoint}/${bucket}/${key}`);
    return { url, canonicalUri: canonicalPath(url.pathname) };
  }
  const root = new URL(endpoint);
  const url = new URL(`${root.protocol}//${bucket}.${root.host}/${key}`);
  return { url, canonicalUri: canonicalPath(url.pathname) };
}

function authorization(input: {
  method: string;
  canonicalUri: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  payloadHash: string;
  amzDate: string;
  dateStamp: string;
}): string {
  const headerNames = Object.keys(input.headers)
    .map((name) => name.toLowerCase())
    .sort();
  const canonicalHeaders = headerNames
    .map((name) => `${name}:${input.headers[name]!.trim()}\n`)
    .join("");
  const signedHeaders = headerNames.join(";");
  const canonicalRequest = [
    input.method,
    input.canonicalUri,
    canonicalQuery(input.query),
    canonicalHeaders,
    signedHeaders,
    input.payloadHash,
  ].join("\n");
  const credentialScope = `${input.dateStamp}/${config.S3_REGION}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    input.amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const signature = hmac(
    signingKey(config.S3_SECRET_KEY, input.dateStamp, config.S3_REGION),
    stringToSign,
  ).toString("hex");
  return `AWS4-HMAC-SHA256 Credential=${config.S3_ACCESS_KEY}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

export function presignGetObjectUrl(key: string, now = new Date()): string {
  const { url, canonicalUri } = objectLocation(key);
  const { amzDate, dateStamp } = amzTimestamps(now);
  const credential = `${config.S3_ACCESS_KEY}/${dateStamp}/${config.S3_REGION}/s3/aws4_request`;
  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": credential,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(PRESIGN_EXPIRES_SECONDS),
    "X-Amz-SignedHeaders": "host",
  };
  const canonicalHeaders = "host:" + url.host + "\n";
  const canonicalRequest = [
    "GET",
    canonicalUri,
    canonicalQuery(query),
    canonicalHeaders,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const credentialScope = `${dateStamp}/${config.S3_REGION}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const signature = hmac(
    signingKey(config.S3_SECRET_KEY, dateStamp, config.S3_REGION),
    stringToSign,
  ).toString("hex");
  query["X-Amz-Signature"] = signature;
  const search = canonicalQuery(query);
  return `${url.origin}${url.pathname}?${search}`;
}

export function createS3ObjectStore(options?: {
  fetchImpl?: typeof fetch;
  now?: () => Date;
}): ChatObjectStore {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const now = options?.now ?? (() => new Date());

  async function signedFetch(input: {
    method: "GET" | "PUT";
    key: string;
    body?: Buffer;
    contentType?: string;
  }): Promise<Response> {
    const { url, canonicalUri } = objectLocation(input.key);
    const { amzDate, dateStamp } = amzTimestamps(now());
    const payloadHash = input.body ? sha256Hex(input.body) : sha256Hex("");
    const headers: Record<string, string> = {
      host: url.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
    };
    if (input.contentType) headers["content-type"] = input.contentType;
    const auth = authorization({
      method: input.method,
      canonicalUri,
      query: {},
      headers,
      payloadHash,
      amzDate,
      dateStamp,
    });
    const requestHeaders: Record<string, string> = {
      Authorization: auth,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
    };
    if (input.contentType) requestHeaders["Content-Type"] = input.contentType;
    return fetchImpl(url, {
      method: input.method,
      headers: requestHeaders,
      body: input.body ? new Uint8Array(input.body) : undefined,
    });
  }

  return {
    get configured() {
      return isS3Configured();
    },
    async putObject(input) {
      const response = await signedFetch({
        method: "PUT",
        key: input.key,
        body: input.body,
        contentType: input.contentType,
      });
      if (!response.ok) {
        throw new Error("图片上传失败。");
      }
    },
    async getObject(key) {
      const response = await signedFetch({ method: "GET", key });
      if (response.status === 404) return null;
      if (!response.ok) {
        throw new Error("图片读取失败。");
      }
      const contentType =
        response.headers.get("content-type")?.split(";")[0]?.trim() ||
        "application/octet-stream";
      const body = Buffer.from(await response.arrayBuffer());
      return { body, contentType };
    },
    browserUrl(key, attachmentId) {
      if (config.S3_PUBLIC_BASE_URL) {
        return `${config.S3_PUBLIC_BASE_URL}/${key}`;
      }
      return `${PREVIEW_PATH_PREFIX}${attachmentId}`;
    },
    async modelUrl(key) {
      if (config.S3_PUBLIC_BASE_URL) {
        return `${config.S3_PUBLIC_BASE_URL}/${key}`;
      }
      return presignGetObjectUrl(key, now());
    },
  };
}
