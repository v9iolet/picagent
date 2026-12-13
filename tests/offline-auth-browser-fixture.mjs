import { chromium } from "playwright";
import { createServer } from "./offline-vite.mjs";
import { createSuiteStudioApp } from "@picagent/api/app";
import { AuthService, loadAuthServiceOptionsFromEnv } from "@picagent/core/auth/auth-service";
import { MemoryAuthRepository } from "@picagent/core/repositories/memory-auth-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";

export async function fixture(t, deps = {}, cacheDir = "node_modules/.vite-browser-auth") {
  let time = Date.now();
  // The browser can have overlapping captcha requests while navigating between forms.
  // Each real, single-use challenge has a test-known answer.
  const captchaCode = "AB2Z";
  const mail = new Map();
  const authService = new AuthService(new MemoryAuthRepository(), {
    ...loadAuthServiceOptionsFromEnv({}),
    emailSender: { async send(email, purpose, otp) { mail.set(purpose + email, otp); } },
    now: () => new Date(time),
    generateCaptchaCode: () => captchaCode,
  });
  await authService.ensureDefaultAdmin();
  const api = createSuiteStudioApp({ authService, repository: new MemorySuiteRepository(), storage: new MemoryStorage(), ...deps });
  t.after(() => api.dispose());
  const calls = [];
  const vite = await createServer({
    cacheDir,
    server: { host: "127.0.0.1", port: 0 },
    plugins: [{
      name: "offline-admin-api",
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          const url = new URL(req.url, "http://localhost");
          if (!url.pathname.startsWith("/api/")) return next();
          try {
            const chunks = [];
            for await (const chunk of req) chunks.push(chunk);
            const bytes = Buffer.concat(chunks);
            const result = await api.requestHttp(req.method, url, req.headers, async () => bytes);
            calls.push({ method: req.method, path: url.pathname, query: url.search, status: result.status });
            res.writeHead(result.status, { "content-type": "application/json", ...result.headers });
            res.end(result.raw ?? JSON.stringify(result.body));
          } catch (error) { next(error); }
        });
      },
    }],
  });
  t.after(() => vite.close());
  await vite.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  return { page, url: vite.resolvedUrls.local[0], calls, authService, mail, captchaCode, advance: ms => time += ms };
}
