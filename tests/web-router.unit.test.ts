import assert from "node:assert/strict";
import test from "node:test";
import {
  authSearch, boardSearch, canvasSearch, emptySearch, homeSearch, librarySearch, loginSearch,
  parseSearch, productsSearch, stringifySearch, studioSearch,
} from "@picagent/web/app/route-search.ts";
import { isPreviewPath, sanitizeNextPath } from "@picagent/web/context/auth-navigation.ts";

test("网址数字 ID 保持字符串，重复参数可透传，单值字段遇到重复时降级", () => {
  const query = "?session=123&selected=01&from=old&from=next&view=gallery";
  const parsed = parseSearch(query);
  assert.equal(homeSearch.parse(parsed).session, "123");
  assert.equal(productsSearch.parse(parsed).selected, "01");
  assert.equal(stringifySearch(parsed), query);
  assert.equal(homeSearch.parse(parseSearch("?session=1&session=2")).session, undefined);
  assert.equal(stringifySearch({ view: undefined }), "");
});

test("路由参数只保留声明的字段，修剪记录 ID 并分别校验画布与风格库模式", () => {
  assert.deepEqual(emptySearch.parse({ extra: "ignored" }), {});
  assert.deepEqual(homeSearch.parse({ session: "  abc ", selected: "p" }), { session: "abc" });
  assert.deepEqual(productsSearch.parse({ selected: "  p " }), { selected: "p" });
  assert.deepEqual(authSearch.parse({ next: "/create/suite#card", reason: "action" }), { next: "/create/suite#card" });
  assert.deepEqual(loginSearch.parse({ next: "/products", reason: "action" }), { next: "/products", reason: "action" });
  assert.deepEqual(studioSearch.parse({ suite: " s ", productCardId: " p " }), { suite: "s", productCardId: "p" });
  for (const view of ["board", "gallery"]) assert.equal(canvasSearch.parse({ view }).view, view);
  for (const tab of ["templates", "assets"]) assert.equal(librarySearch.parse({ tab }).tab, tab);
  assert.equal(librarySearch.parse({ tab: "gallery" }).tab, undefined);
  assert.equal(canvasSearch.parse({ view: "assets" }).view, undefined);
});

test("缺失、重复、类型不匹配或编码损坏的参数独立降级，不丢失其他有效字段", () => {
  for (const schema of [emptySearch, homeSearch, authSearch, loginSearch, studioSearch, productsSearch, boardSearch, librarySearch]) {
    assert.deepEqual(schema.parse({}), {});
  }
  for (const bad of [null, true, 12, {}, ["first", "second"], "", "  ", "a\x00b", "�"]) {
    assert.equal(homeSearch.parse({ session: bad }).session, undefined);
    assert.equal(productsSearch.parse({ selected: bad }).selected, undefined);
    assert.equal(librarySearch.parse({ tab: bad }).tab, undefined);
    assert.deepEqual(loginSearch.parse({ next: bad, reason: "action" }), { next: undefined, reason: "action" });
    assert.deepEqual(studioSearch.parse({ suite: "s", productCardId: bad }), { suite: "s", productCardId: undefined });
    assert.deepEqual(boardSearch.parse({ view: bad, editTask: "t" }), { view: undefined, editTask: "t" });
  }
});

test("访客和退出登录共用预览边界，查询参数、路径记录及管理员别名都受保护", () => {
  for (const path of ["/", "/create/suite/", "/create/canvas?view=board", "/settings/preferences#model", "/style-library?tab=assets"]) {
    assert.ok(isPreviewPath(path), path);
  }
  for (const path of ["/?session=123", "/create/suite?productCardId=p", "/create/replica?suite=s",
    "/products?selected=&selected=p", "/create/viral-video/v", "/suites/s", "/suites/s/board", "/reverse/p",
    "/admin/users/", "/templates/", "/style-library/?tab=templates#edit"]) {
    assert.equal(isPreviewPath(path), false, path);
  }
});

test("next 拒绝外站和编码后的认证页自环，正常的站内查询与锚点原样保留", () => {
  for (const raw of ["https://evil.test", "//evil.test", "/\\evil.test", "/%2Fevil.test", "/%5Cevil.test",
    "/%6cogin", "/a/../register", "/forgot-password#top", "/login?next=/products", "/%E0%A4"]) {
    assert.equal(sanitizeNextPath(raw), "/", raw);
  }
  const next = "/products?selected=id&text=%E5%9B%BE#details";
  assert.equal(sanitizeNextPath(next), next);
});
