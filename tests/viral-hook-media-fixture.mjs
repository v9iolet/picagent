import sharp from "sharp";
import { builtinHooks } from "@picagent/core/viral-video/hook-seeds";

// Keep the real external URLs in the UI and serve both poster orientations offline.
export async function mockMixkitMedia(page, clip) {
  const poster = (width, height) => sharp({ create: { width, height, channels: 3, background: "brown" } }).jpeg().toBuffer();
  const portrait = await poster(180, 320);
  const landscape = await poster(320, 180);
  await page.route("https://assets.mixkit.co/videos/**", route => {
    const url = route.request().url();
    if (url.endsWith(".mp4")) return route.fulfill({ contentType: "video/mp4", body: clip });
    return route.fulfill({ contentType: "image/jpeg", body: url === builtinHooks[1].externalCoverUrl ? landscape : portrait });
  });
}
