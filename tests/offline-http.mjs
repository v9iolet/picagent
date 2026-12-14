import { buffer } from "node:stream/consumers";

// Keep Vite and Playwright on the same wire format, including multipart, cookies and binary previews.
export async function injectApi(api, req, payload) {
  const response = await api.fastify.inject({
    method: req.method, url: req.url, headers: req.headers,
    payload: payload ?? await buffer(req),
  });
  const { statusCode: status, headers, rawPayload: raw } = response;
  return headers["content-type"]?.includes("application/json")
    ? { status, headers, body: response.json() } : { status, headers, raw };
}

export async function forwardApi(api, req, res, payload) {
  const result = await injectApi(api, req, payload);
  res.writeHead(result.status, result.headers);
  res.end(result.raw ?? JSON.stringify(result.body));
  return result;
}

export async function fulfillApi(api, route) {
  const req = route.request();
  const url = new URL(req.url());
  const response = await api.fastify.inject({
    method: req.method(), url: url.pathname + url.search, headers: req.headers(), payload: req.postDataBuffer() ?? undefined,
  });
  return route.fulfill({ status: response.statusCode, headers: response.headers, body: response.rawPayload });
}
