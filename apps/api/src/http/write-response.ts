import type { ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import type { AppResponse } from "@picagent/core/api-response";

export async function writeResponse(res: ServerResponse, response: AppResponse) {
  res.statusCode = response.status;
  for (const [name, value] of Object.entries(response.headers ?? {})) res.setHeader(name, value);
  if (response.headers?.location) {
    res.end();
  } else if (response.stream) {
    // pipeline destroys the response on a source error too. Capture which side failed first.
    let sourceFailedWhileConnected = false;
    const onSourceError = () => { sourceFailedWhileConnected = !res.destroyed; };
    response.stream.once("error", onSourceError);
    try {
      await pipeline(response.stream, res);
    } catch (error) {
      const prematureClose = error instanceof Error && "code" in error && error.code === "ERR_STREAM_PREMATURE_CLOSE";
      if (prematureClose || (res.destroyed && !sourceFailedWhileConnected)) return;
      console.error("Response stream failed", error instanceof Error ? error.message : error);
      res.destroy();
    } finally {
      response.stream.off("error", onSourceError);
    }
  } else if (response.raw) {
    res.setHeader("content-type", response.headers?.["content-type"] ?? "application/octet-stream");
    res.setHeader("cache-control", response.headers?.["cache-control"] ?? "private, max-age=60");
    res.end(response.raw);
  } else {
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify(response.body));
  }
}
