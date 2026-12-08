import test from "node:test";
import { exerciseWorkspaceIsolation } from "./workspace-isolation-fixture.js";

test("商品建档与图片库 HTTP 接口按内存工作区隔离", () => exerciseWorkspaceIsolation());
