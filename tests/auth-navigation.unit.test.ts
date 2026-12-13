import assert from "node:assert/strict";
import test from "node:test";
import { authLink, isPreviewPath } from "@picagent/web/context/auth-navigation.ts";

test("返回预览与退出登录共用常规页面规则，资源深链接和管理入口回首页", () => {
  for (const path of ["/", "/create/suite", "/create/replica", "/create/viral-video", "/create/aplus",
    "/create/canvas", "/products?search=鞋", "/assets", "/style-library?tab=assets", "/settings/preferences#model"]) {
    assert.equal(isPreviewPath(path), true, path);
  }
  for (const path of ["/?session=id", "/create/suite?id=x&suite=id", "/create/canvas/id", "/create/viral-video/id",
    "/create/replica?productCardId=p", "/create/aplus?suite=id", "/products?selected=id", "/templates",
    "/style-library?tab=templates", "/admin/users", "/suites/id/board", "/reverse/id", "/login", "//%"]) {
    assert.equal(isPreviewPath(path), false, path);
  }
});

test("认证链接保留 next 的查询和锚点以及 action 来源", () => {
  const next = "/products?selected=品&view=full#details";
  for (const path of ["/login", "/register", "/forgot-password"] as const) {
    const url = new URL(authLink(path, next, "action"), "http://localhost");
    assert.equal(url.pathname, path);
    assert.equal(url.searchParams.get("next"), next);
    assert.equal(url.searchParams.get("reason"), "action");
  }
});
