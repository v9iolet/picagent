import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, resolve, sep } from "node:path";
import { parseSync } from "vite";

// Restrict every edge to an earlier layer. No app is a dependency of another package.
const layers = {
  "packages/shared": [],
  "packages/core": ["shared"],
  "apps/api": ["shared", "core"],
  "apps/worker": ["shared", "core"],
  "apps/web": ["shared"],
};
const browserDependencies = new Set([
  "@hookform/resolvers",
  "@tanstack/react-query",
  "@tanstack/react-router",
  "@tanstack/react-table",
  "@xyflow/react",
  "class-variance-authority",
  "clsx",
  "konva",
  "lucide-react",
  "radix-ui",
  "react",
  "react-dom",
  "react-hook-form",
  "react-konva",
  "tailwind-merge",
  "zod",
  "zustand"
]);

function* imports(node) {
  if (!node || typeof node !== "object") return;
  if (["ImportDeclaration", "ExportNamedDeclaration", "ExportAllDeclaration", "ImportExpression", "TSImportType"].includes(node.type)) {
    if (node.source) yield node.source.value;
  } else if (node.type === "CallExpression" && node.callee.name === "require") {
    yield node.arguments[0].value;
  }
  for (const child of Object.values(node)) yield* imports(child);
}

for (const [dir, allowed] of Object.entries(layers)) {
  const name = "@picagent/" + dir.split("/")[1];
  const manifest = JSON.parse(readFileSync(dir + "/package.json", "utf8"));
  assert.equal(manifest.name, name);
  const dependencies = Object.keys(manifest.dependencies ?? {});
  const workspace = allowed.map(pkg => "@picagent/" + pkg);
  const browser = dir === "packages/shared" || dir === "apps/web";
  const declared = [...dependencies, ...Object.keys(manifest.devDependencies ?? {})];
  assert.deepEqual(declared.filter(pkg => pkg.startsWith("@picagent/")).sort(), [...workspace].sort(), name);
  if (browser) {
    for (const dep of dependencies) {
      assert(workspace.includes(dep) || browserDependencies.has(dep), name + " depends on " + dep);
    }
  }

  const root = resolve(dir, "src");
  const files = readdirSync(root, { recursive: true }).filter(file => /\.tsx?$/.test(file));
  for (const file of files) {
    const path = resolve(root, file);
    const { program, errors } = parseSync(path, readFileSync(path, "utf8"));
    assert.equal(errors.length, 0, path);
    for (const specifier of imports(program)) {
      const message = path + " imports " + specifier;
      assert.equal(typeof specifier, "string", message);
      if (specifier.startsWith(".")) {
        assert(resolve(dirname(path), specifier).startsWith(root + sep), message);
      } else if (dir === "apps/web" && specifier.startsWith("@/")) {
        assert(resolve(root, specifier.slice(2)).startsWith(root + sep), message);
      } else if (isBuiltin(specifier)) {
        assert(!browser, message);
      } else {
        assert(dependencies.some(dep => specifier === dep || specifier.startsWith(dep + "/")), message);
      }
    }
  }
  console.log(name, files.length, "files ->", workspace.join(", ") || "none");
}
