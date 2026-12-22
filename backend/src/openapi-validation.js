import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Ajv from "ajv";

export const openApi = JSON.parse(readFileSync(new URL("../../docs/openapi.json", import.meta.url), "utf8"));
const ajv = new Ajv({ strict: true, allowUnionTypes: true, allErrors: true });
const validators = new Map();
const source = "https://kitewell.local/openapi.json";
const definitions = JSON.parse(JSON.stringify(openApi.components.schemas)
  .replaceAll("#/components/schemas/", "#/definitions/"));
ajv.addSchema({ $id: source, definitions });

export function assertOpenApiResponse(url, status, body) {
  const pathname = new URL(url, "https://kitewell.local").pathname;
  const key = pathname.replace(/^(\/api\/(?:account|payments))\/[^/]+$/, "$1/{address}");
  const response = openApi.paths[key]?.get?.responses[status];
  assert.ok(response, `Undocumented GET ${pathname} status ${status}`);
  let validate = validators.get(response);
  if (!validate) {
    const { $ref } = response.content["application/json"].schema;
    validate = ajv.compile({ $ref: source + $ref.replace("#/components/schemas/", "#/definitions/") });
    validators.set(response, validate);
  }
  assert.ok(validate(body), `GET ${pathname} returned an invalid ${status} body: ${ajv.errorsText(validate.errors)}`);
}
