import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const config = readFileSync(new URL("../deploy/nginx/default.conf", import.meta.url), "utf8")
  .replace(/#.*$/gm, "").replace(/\s+/g, " ");

function directives(block: string, ...expected: string[]) {
  for (const directive of expected) assert.ok(block.includes(directive + ";"), directive);
}

function location(selector: string) {
  const start = "location " + selector + " {";
  assert.ok(config.includes(start), selector);
  return config.split(start)[1].split("}")[0];
}

test("Nginx 同域代理保留协议、客户端和原始请求路径，允许大上传与流式下载", () => {
  assert.match(config, /map \$http_x_forwarded_proto \$forwarded_proto \{ default \$http_x_forwarded_proto; "" \$scheme; \}/);
  directives(config, "listen 80", "root /usr/share/nginx/html", "gzip on", "client_max_body_size 200M",
    "client_body_timeout 600s", "proxy_http_version 1.1", "proxy_set_header Host $http_host",
    "proxy_set_header X-Real-IP $remote_addr", "proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for",
    "proxy_set_header X-Forwarded-Proto $forwarded_proto", "proxy_read_timeout 600s",
    "proxy_send_timeout 600s", "proxy_buffering off");
  const gzip = config.match(/gzip_types ([^;]+);/)?.[1].split(" ");
  for (const type of ["text/plain", "text/css", "application/javascript", "application/json", "image/svg+xml", "application/xml"]) {
    assert.ok(gzip?.includes(type), type);
  }
  directives(config, "error_page 400 = /invalid-target");
  directives(location("= /invalid-target"), 'add_header Cache-Control "no-store" always');
  for (const selector of ["= /api", "^~ /api/", "~* ^/api(?:/|$)"]) {
    directives(location(selector), "proxy_pass http://api:3001");
  }
});

test("入口和图片库可刷新，哈希文件长期缓存，缺失的静态资源不会回退到 HTML", () => {
  const noCache = 'add_header Cache-Control "no-cache" always';
  directives(location("/"), "try_files $uri $uri/ /index.html", noCache);
  directives(location("= /index.html"), "try_files $uri $uri/ /index.html", noCache);
  directives(location("= /assets"), "try_files /index.html =404", noCache);
  directives(location("= /assets/"), "try_files /index.html =404", noCache);
  for (const dir of ["^~ /assets/", "^~ /viral-video/"]) {
    directives(location(dir), "try_files $uri =404", 'add_header Cache-Control "public, max-age=3600" always');
  }
  const hashed = '~* "^/assets/.*-[A-Za-z0-9_-]{8}\\.(js|css)$"';
  // The regex must be nested: a sibling regex cannot override a ^~ prefix.
  assert.ok(config.split("location ^~ /assets/ {")[1].split("}")[0].includes("location ~* \"^/assets/"));
  directives(location(hashed), "try_files $uri =404", 'add_header Cache-Control "public, max-age=31536000, immutable" always');
});
