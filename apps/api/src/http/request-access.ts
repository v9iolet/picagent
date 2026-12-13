import { getCurrentActor, requireAdminActor, requireAuthenticatedActor } from "@picagent/core/auth/request-actor";
import { decodeParam } from "./router.js";

const publicAuthRoutes = new Set([
  "GET /api/auth/session", "GET /api/auth/captcha", "POST /api/auth/login", "POST /api/auth/logout",
  "POST /api/auth/email/send-code", "POST /api/auth/register", "POST /api/auth/password/reset",
]);

export function isPromptResource(id: string): boolean {
  // The PostgreSQL library uses "prompt:" for template version resources.
  return id.startsWith("prompt:") || id.startsWith("prompt-template:");
}

export function requireRouteAccess(method: string, path: string) {
  const verb = method.toUpperCase();
  const start = path.indexOf("?");
  const pathname = start === -1 ? path : path.slice(0, start);
  if (publicAuthRoutes.has(`${verb} ${pathname}`)) return;
  const query = new URLSearchParams(start === -1 ? "" : path.slice(start + 1));
  if (getCurrentActor().kind === "guest" && verb === "GET") {
    if (pathname === "/api/platforms") return;
    if (pathname === "/api/viral-video/creators" && query.getAll("scope").every(scope => scope === "system")) return;
    // The portrait handler checks sourceKind on the same row that supplies the image.
    if (/^\/api\/viral-video\/creators\/[^/]+\/(?:image|thumbnail)$/.test(pathname)) return;
  }
  const actor = requireAuthenticatedActor();
  if (actor.kind === "offline_test" || actor.role === "admin") return;
  const resource = /^\/api\/library\/resources\/([^/]+)/.exec(pathname);
  if (pathname === "/api/openapi.json" || /^\/api\/(?:admin|prompt-templates)(?:\/|$)/.test(pathname) ||
      (verb === "POST" && ["/api/rag/chunks/search", "/api/viral-video/creators/system"].includes(pathname)) ||
      (/^\/api\/library\/(?:assets|resources)(?:\/|$)/.test(pathname) && query.getAll("resourceType").includes("prompt_template")) ||
      (resource && isPromptResource(decodeParam(resource[1]) ?? ""))) requireAdminActor();
}
