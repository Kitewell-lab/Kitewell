import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The request helpers in api.js build their URLs by hand. This holds every
 * backend path they use against the OpenAPI document the backend serves, so a
 * renamed or removed route fails here instead of at runtime.
 */

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
const openApi = JSON.parse(read("../../backend/src/openapi.json"));
const documented = Object.keys(openApi.paths).map((path) => path.replace(/\{[^}]+\}/g, "{}"));

/** Backend paths in api.js, with each interpolation written as `{}`. */
function requestPaths() {
  const source = read("./api.js");
  const paths = [];
  for (const [, raw] of source.matchAll(/\$\{requireApiBase\(\)\}((?:\/[A-Za-z0-9_-]+|\/\$\{[^}]*\}|\$\{[^}]*\})+)/g)) {
    const segments = raw.match(/\/[A-Za-z0-9_-]+|\/\$\{[^}]*\}|\$\{[^}]*\}/g);
    let path = "";
    let open = false;
    for (const segment of segments) {
      if (segment.startsWith("/${")) path += "/{}";
      // A trailing `${query}` or `${path}` is not a path segment of its own.
      else if (segment.startsWith("${")) { open = true; break; }
      else path += segment;
    }
    paths.push({ path, open });
  }
  return paths;
}

describe("frontend request helpers and the OpenAPI document", () => {
  it("only call routes the backend documents", () => {
    const paths = requestPaths();
    expect(paths.length).toBeGreaterThan(10);
    for (const { path, open } of paths) {
      const known = documented.includes(path) || (open && documented.some((item) => item.startsWith(`${path}/`)));
      expect(known, `api.js calls undocumented route ${path}`).toBe(true);
    }
  });

  it("recognises an undocumented path", () => {
    expect(documented).toContain("/api/account/{}");
    expect(documented).not.toContain("/api/account/{}/nope");
  });
});
