import * as z from "zod";

// All URL fields in this app are strings. TanStack's JSON defaults turn
// numeric IDs into numbers and collapse repeated legacy keys into JSON.
export function parseSearch(search: string) {
  const result: Record<string, string | string[]> = Object.create(null);
  for (const [key, value] of new URLSearchParams(search)) {
    const previous = result[key];
    if (previous === undefined) result[key] = value;
    else if (Array.isArray(previous)) previous.push(value);
    else result[key] = [previous, value];
  }
  return result;
}

export function stringifySearch(search: Record<string, unknown>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (typeof item === "string") params.append(key, item);
    }
  }
  return params.size ? "?" + params : "";
}

const text = z.string().trim().min(1).regex(/^[^\u0000-\u001f\u007f\ufffd]+$/).optional().catch(undefined);
export const emptySearch = z.object({});
export const homeSearch = z.object({ session: text });
export const authSearch = z.object({ next: text });
export const loginSearch = authSearch.extend({ reason: text });
export const studioSearch = z.object({ suite: text, productCardId: text });
export const canvasSearch = z.object({ view: z.enum(["board", "gallery"]).optional().catch(undefined) });
// One-shot editor links still arrive from saved canvas URLs.
export const boardSearch = canvasSearch.extend({ editTask: text, editVersion: text });
export const productsSearch = z.object({ selected: text });
export const librarySearch = z.object({ tab: z.enum(["assets", "templates"]).optional().catch(undefined) });
