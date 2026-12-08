import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Agent } from "undici";
import { allowPrivateModelBaseUrl } from "../config.js";
import { isPublicAddress } from "./public-url-network.js";

export class PrivateModelUrlError extends Error {
  readonly code = "PRIVATE_MODEL_CHANNEL_URL_FORBIDDEN";
  readonly status = 400;
  constructor() { super("出于安全限制，模型渠道接口地址不得指向本地环回或内网私有地址"); }
}

const lookupAll = (host: string) => lookup(host, { all: true });

export function createModelChannelNetwork(options: { allowPrivateBaseUrl?: boolean; lookup?: typeof lookupAll } = {}) {
  const resolve = options.lookup ?? lookupAll;
  function checkHost(url: URL) {
    const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
    if (/(^|\.)(localhost|local|internal)$/.test(host) || (isIP(host) && !isPublicAddress(host))) {
      throw new PrivateModelUrlError();
    }
    return host;
  }
  async function addresses(host: string) {
    const answers = await resolve(host);
    if (!answers.length || answers.some(row => !isPublicAddress(row.address))) throw new PrivateModelUrlError();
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
      if (allowPrivate()) return;
      const host = checkHost(new URL(baseUrl));
      if (!isIP(host)) await addresses(host);
    },
    async fetch(url: string | URL, init: RequestInit, fetcher = fetch) {
      const allow = allowPrivate();
      if (!allow) checkHost(new URL(url));
      const request = { ...init, redirect: "error" as const, ...(!allow && { dispatcher }) };
      try { return await fetcher(url, request); }
      catch (error) {
        if (error instanceof Error && error.cause instanceof PrivateModelUrlError) throw error.cause;
        throw error;
      }
    },
  };
}

export const modelChannelNetwork = createModelChannelNetwork();
