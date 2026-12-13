import { workspacePath } from "./workspace-path.js";
import { config as loadDotenv } from "dotenv";
import ipaddr from "ipaddr.js";

loadDotenv({ path: workspacePath(".env"), override: false });

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required configuration: ${name}`);
  return value;
}

function positiveInteger(name: string, fallback?: number): number {
  const raw = process.env[name]?.trim();
  if (!raw && fallback !== undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`Invalid configuration: ${name}`);
  return value;
}

function optionalPositiveInteger(name: string) {
  return process.env[name]?.trim() ? positiveInteger(name) : undefined;
}

export function loadPostgresConfig() {
  return {
    host: required("PG_HOST"),
    port: positiveInteger("PG_PORT", 5432),
    database: required("PG_DATABASE"),
    user: required("PG_USER"),
    password: required("PG_PASSWORD"),
    ssl: process.env.PG_SSL?.trim() === "true" ? { rejectUnauthorized: false } : undefined,
  };
}

const globalUnicastV6 = ipaddr.IPv6.parseCIDR("2000::/3");

function publicMediaEndpoint(raw: string): URL | undefined {
  // Validate the original authority before URL parsing normalizes dot segments or empty query strings.
  if (!/^https:\/\/[^/\\?#@\s]+\/?$/i.test(raw)) return undefined;
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (url.port === "0") return undefined;
    if (ipaddr.isValid(host)) {
      const ip = ipaddr.process(host);
      if (ip.range() !== "unicast" || (ip.kind() === "ipv6" && !ip.match(globalUnicastV6))) return undefined;
    } else {
      const labels = host.split(".");
      if (labels.length < 2 || host.endsWith(".localhost") || host.length > 253 ||
        !labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return undefined;
    }
    return url;
  } catch { return undefined; }
}

export function loadServerConfig() {
  const endpoint = required("MINIO_ENDPOINT");
  const minioEndpoint = new URL(endpoint);
  const explicit = process.env.MINIO_PUBLIC_ENDPOINT?.trim();
  const publicEndpoint = publicMediaEndpoint(explicit || endpoint);
  if (explicit && !publicEndpoint) throw new Error("Invalid configuration: MINIO_PUBLIC_ENDPOINT");
  if (minioEndpoint.pathname !== "/") throw new Error("MINIO_ENDPOINT must not contain a path");
  return {
    port: positiveInteger("PORT", 3001),
    videoTaskTimeoutMs: optionalPositiveInteger("VIDEO_TASK_TIMEOUT_MS"),
    videoPollIntervalMs: optionalPositiveInteger("VIDEO_POLL_INTERVAL_MS"),
    postgres: loadPostgresConfig(),
    minio: {
      publicEndpoint,
      endPoint: minioEndpoint.hostname.replace(/^\[|\]$/g, ""),
      port: minioEndpoint.port ? Number(minioEndpoint.port) : minioEndpoint.protocol === "https:" ? 443 : 80,
      useSSL: minioEndpoint.protocol === "https:",
      accessKey: required("MINIO_ACCESS_KEY"),
      secretKey: required("MINIO_SECRET_KEY"),
      region: process.env.MINIO_REGION?.trim() || "us-east-1",
      bucket: required("MINIO_BUCKET"),
      legacyBucket: process.env.MINIO_LEGACY_BUCKET?.trim() || undefined,
    },
  };
}

export function allowPrivateModelBaseUrl() {
  return process.env.MODEL_ALLOW_PRIVATE_BASE_URL === "true";
}
