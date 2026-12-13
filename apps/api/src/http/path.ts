export function isApiPathname(pathname: string): boolean {
  return /^\/api(?:\/|$)/i.test(pathname);
}

export function decodeParam(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}
