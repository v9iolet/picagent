import { createContext, type MouseEvent } from "react";

export const NavigationContext = createContext<((url: string) => void) | undefined>(undefined);

export function navigateOnClick(navigate: (to: string) => void) {
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const href = event.currentTarget.getAttribute("href");
    if (!href) return;
    event.preventDefault();
    navigate(href);
  };
}

export type AuthPath = "/login" | "/register" | "/forgot-password";
export function isAuthPath(path: string): path is AuthPath {
  return path === "/login" || path === "/register" || path === "/forgot-password";
}

export function sanitizeNextPath(raw: string | null | undefined): string {
  if (!raw?.startsWith("/") || raw.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(raw)) return "/";
  const url = new URL(raw, "https://picagent.invalid");
  if (url.pathname.includes("//") || /^\/(?:login|register|forgot-password)/.test(url.pathname)) return "/";
  return raw;
}

export function authLink(path: AuthPath, next: string, reason?: string | null) {
  const params = new URLSearchParams({ next: sanitizeNextPath(next) });
  if (reason) params.set("reason", reason);
  return path + "?" + params;
}

export function isAdminPath(path: string, params: URLSearchParams) {
  return path === "/templates" || /^\/admin\/users\/?$/.test(path) || (path === "/style-library" && params.get("tab") === "templates");
}

const previewPaths = new Set(["/", "/create/suite", "/create/canvas", "/create/replica", "/create/aplus",
  "/create/viral-video", "/products", "/assets", "/style-library", "/settings", "/settings/preferences"]);

export function isPreviewPath(raw: string) {
  if (sanitizeNextPath(raw) !== raw) return false;
  const { pathname, searchParams } = new URL(raw, "https://picagent.invalid");
  const path = pathname.replace(/\/$/, "") || "/";
  return previewPaths.has(path) && !isAdminPath(path, searchParams)
    && !(path === "/" && searchParams.has("session"))
    && !["suite", "productCardId", "selected"].some(key => searchParams.getAll(key).some(value => value.trim()));
}

export function currentPath() {
  return location.pathname + location.search + location.hash;
}
