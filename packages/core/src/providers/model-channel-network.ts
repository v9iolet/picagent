import dns from "node:dns/promises";
import { isIP } from "node:net";
import { Agent, type Dispatcher } from "undici";
import { allowPrivateModelBaseUrl } from "../config.js";
import { canConnect, isPublicAddress, type LocalNetwork } from "./public-url-network.js";

export class PrivateModelUrlError extends Error {
  readonly code = "PRIVATE_MODEL_CHANNEL_URL_FORBIDDEN";
  readonly status = 400;
  constructor() { super("出于安全限制，模型渠道接口地址不得指向本地环回或内网私有地址"); }
}

const lookupAll = (host: string) => dns.lookup(host, { all: true });
const normalizeHost = (host: string) => host.replace(/\.+$/, "").replace(/^\[|\]$/g, "").toLowerCase();
const localHostname = /(^|\.)(localhost|local|internal)$/;

export function createModelChannelNetwork(options: {
  allowPrivateBaseUrl?: boolean;
  lookup?: typeof lookupAll;
  network?: LocalNetwork;
} = {}) {
  const resolve = options.lookup ?? lookupAll;
  function checkHost(url: URL, allowPrivate: boolean) {
    if (!["https:", "http:"].includes(url.protocol)) throw new TypeError("模型渠道接口地址仅支持 HTTP(S)");
    const host = normalizeHost(url.hostname);
    if (!allowPrivate && (localHostname.test(host) || (isIP(host) && !isPublicAddress(host)))) {
      throw new PrivateModelUrlError();
    }
    return host;
  }
  async function addresses(host: string) {
    const normalizedHost = normalizeHost(host);
    if (localHostname.test(normalizedHost)) throw new PrivateModelUrlError();
    const answers = await resolve(normalizedHost);
    let allowed: boolean;
    try {
      allowed = canConnect(normalizedHost, answers, options.network);
    } catch {
      allowed = false;
    }
    if (!allowed) throw new PrivateModelUrlError();
    return answers;
  }
  const dispatcher = new Agent({ connect: { lookup(host, opts, callback) {
    addresses(host).then(rows => {
      if (opts.all) callback(null, rows);
      else callback(null, rows[0].address, rows[0].family);
    }, error => callback(error, []));
  } } });
  const allowPrivate = () => options.allowPrivateBaseUrl ?? allowPrivateModelBaseUrl();
  return {
    async validate(baseUrl: string) {
      const allow = allowPrivate();
      const host = checkHost(new URL(baseUrl), allow);
      if (!allow && !isIP(host)) await addresses(host);
    },
    async fetch(url: string | URL, init: RequestInit & { dispatcher?: Dispatcher }, fetcher = fetch) {
      const allow = allowPrivate();
      checkHost(new URL(url), allow);
      const redirect = init.redirect === "manual" ? "manual" : "error";
      // An explicitly supplied transport owns socket-level DNS validation.
      const request = { ...init, redirect } satisfies RequestInit;
      if (!allow) request.dispatcher ??= dispatcher;
      try { return await fetcher(url, request); }
      catch (error) {
        if (error instanceof Error && error.cause instanceof PrivateModelUrlError) throw error.cause;
        throw error;
      }
    },
  };
}

export const modelChannelNetwork = createModelChannelNetwork();
