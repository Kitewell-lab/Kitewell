import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * Test helper: checks a response body against the schema the OpenAPI document
 * records for that route and status. It understands the JSON Schema keywords
 * the document uses and throws on any other, so a schema cannot be written
 * that silently validates nothing.
 */

export const openApi = JSON.parse(readFileSync(new URL("./openapi.json", import.meta.url), "utf8"));

const KEYWORDS = new Set([
  "$ref", "type", "const", "enum", "required", "properties", "additionalProperties",
  "items", "oneOf", "minimum", "description",
]);

function typeOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (Number.isInteger(value)) return "integer";
  return typeof value;
}

function matchesType(value, type) {
  const actual = typeOf(value);
  return actual === type || (type === "number" && actual === "integer");
}

/** Returns a list of `path: problem` strings; empty when `value` is valid. */
export function schemaErrors(schema, value, path = "body") {
  for (const keyword of Object.keys(schema)) {
    assert.ok(KEYWORDS.has(keyword), `Unsupported schema keyword "${keyword}" at ${path}`);
  }
  if (schema.$ref) {
    const name = schema.$ref.replace("#/components/schemas/", "");
    const target = openApi.components.schemas[name];
    assert.ok(target, `Unknown schema reference ${schema.$ref}`);
    return schemaErrors(target, value, path);
  }
  const errors = [];
  if ("const" in schema && value !== schema.const) errors.push(`${path}: expected ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path}: not one of ${JSON.stringify(schema.enum)}`);
  if (schema.type) {
    const types = [].concat(schema.type);
    if (!types.some((type) => matchesType(value, type))) {
      errors.push(`${path}: expected ${types.join(" or ")}, got ${typeOf(value)}`);
      return errors;
    }
  }
  if (schema.oneOf) {
    const matching = schema.oneOf.filter((option) => schemaErrors(option, value, path).length === 0);
    if (matching.length !== 1) errors.push(`${path}: matched ${matching.length} of the oneOf schemas`);
  }
  if (typeof schema.minimum === "number" && typeof value === "number" && value < schema.minimum) {
    errors.push(`${path}: below minimum ${schema.minimum}`);
  }
  if (typeOf(value) === "object") {
    for (const name of schema.required ?? []) {
      if (!(name in value)) errors.push(`${path}: missing ${name}`);
    }
    for (const [name, item] of Object.entries(value)) {
      const property = schema.properties?.[name];
      if (property) errors.push(...schemaErrors(property, item, `${path}.${name}`));
      else if (schema.additionalProperties === false) errors.push(`${path}: undocumented field ${name}`);
    }
  }
  if (typeOf(value) === "array" && schema.items) {
    value.forEach((item, index) => errors.push(...schemaErrors(schema.items, item, `${path}[${index}]`)));
  }
  return errors;
}

/** Path template in the document that matches a concrete request path. */
export function documentedPath(pathname) {
  return Object.keys(openApi.paths).find((template) =>
    new RegExp(`^${template.replace(/\{[^/}]+\}/g, "[^/]+")}$`).test(pathname) &&
    // A literal segment wins over a parameter (`/api/registry/builders`).
    !Object.keys(openApi.paths).some((other) => other !== template && other === pathname));
}

export function assertOpenApiResponse(method, url, status, body) {
  const pathname = new URL(url, "http://kitewell.invalid").pathname;
  const label = `${method.toUpperCase()} ${pathname}`;
  const template = openApi.paths[pathname] ? pathname : documentedPath(pathname);
  const operation = openApi.paths[template]?.[method.toLowerCase()];
  assert.ok(operation, `Undocumented route ${label}`);
  const response = operation.responses[status];
  assert.ok(response, `${label} returned undocumented status ${status}`);
  const schema = response.content?.["application/json"]?.schema;
  assert.ok(schema, `${label} ${status} has no schema in the OpenAPI document`);
  assert.deepEqual(schemaErrors(schema, body), [], `${label} ${status} does not match its schema`);
}
