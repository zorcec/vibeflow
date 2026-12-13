/**
 * Pinned contract case (ticket fw842tzq8lu6b91n02090hpr): the generated v0
 * spec must DECLARE the notification feed's query parameters.
 *
 * The route implements — and the CLI sends — `since`, `limit`, `wait`
 * (long-poll) and the subscription dimensions, but the emitted operation used
 * to carry `"parameters": []`, because `docs/api/v0-contract.json`'s
 * `list-notifications` row declared none. A client generated from that spec
 * could not poll incrementally, could not long-poll, and could not filter.
 *
 * Three layers, so the gap cannot reopen anywhere in the chain:
 * 1. the SOURCE row declares the params (`docs/api/v0-contract.json`);
 * 2. the GENERATED operation renders them with types (`docs/api/openapi.json`,
 *    and the byte-identical embed the board serves);
 * 3. the declared dimension set equals the code's wire vocabulary
 *    (`NOTIFICATION_FILTER_DIMENSIONS`) — a dimension added to the server
 *    without a contract entry fails here instead of shipping undocumented.
 *
 * Non-vacuity is proven synthetically: dropping a rendered param, or declaring
 * a schema-less / duplicated one, must make the generator's lint complain.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { NOTIFICATION_FILTER_DIMENSIONS } from "../../../src/core/notifications.js";
import { OPENAPI_JSON } from "../../../src/server/openapi.gen.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, "..", "..", "..", "..", "..");
const V0_PATH = "/api/v0/notifications";

interface QueryParam {
  name: string;
  in: string;
  description?: string;
  style?: string;
  explode?: boolean;
  schema: {
    type?: string;
    format?: string;
    minimum?: number;
    items?: { type?: string; maxLength?: number };
  };
}

interface ContractOp {
  id: string;
  method: string;
  v0Path: string;
  query?: QueryParam[];
}

interface Contract {
  openapi: Record<string, unknown>;
  conventions: Record<string, unknown>;
  operations: ContractOp[];
}

function readJson<T>(rel: string): T {
  return JSON.parse(readFileSync(join(REPO_ROOT, rel), "utf-8")) as T;
}

const contract = readJson<Contract>("docs/api/v0-contract.json");
const spec = readJson<{
  paths: Record<string, Record<string, { parameters?: QueryParam[] }>>;
}>("docs/api/openapi.json");

const contractRow = contract.operations.find((op) => op.id === "list-notifications");
const specOp = spec.paths[V0_PATH]?.get;
const queryParams = (specOp?.parameters ?? []).filter((p) => p.in === "query");
const byName = new Map(queryParams.map((p) => [p.name, p]));

const gen = (await import(
  "../../../../api-core/scripts/gen-api-artifacts.mjs"
)) as typeof import("../../../../api-core/scripts/gen-api-artifacts.mjs");

describe("v0 contract: GET /api/v0/notifications declares its query params", () => {
  it("the contract row declares a non-empty query set", () => {
    expect(contractRow).toBeDefined();
    expect(Array.isArray(contractRow?.query)).toBe(true);
    expect(contractRow?.query?.length ?? 0).toBeGreaterThan(0);
  });

  it("every declared param reaches the GENERATED operation with a schema", () => {
    for (const declared of contractRow?.query ?? []) {
      const emitted = byName.get(declared.name);
      expect(emitted, `\`${declared.name}\` missing from the generated spec`).toBeDefined();
      expect(emitted?.schema).toBeDefined();
      expect(emitted?.description ?? "").not.toBe("");
    }
  });

  it("renders the incremental-read params with their types", () => {
    expect(byName.get("since")?.schema).toEqual({
      type: "string",
      format: "date-time",
      example: "2026-11-22T16:58:45.140Z",
    });
    expect(byName.get("limit")?.schema.type).toBe("integer");
    expect(byName.get("limit")?.schema.minimum).toBe(1);
    expect(byName.get("wait")?.schema.type).toBe("integer");
    expect(byName.get("wait")?.schema.minimum).toBe(0);
  });

  it("renders the subscription dimensions as repeatable string sets", () => {
    for (const dimension of NOTIFICATION_FILTER_DIMENSIONS) {
      const param = byName.get(dimension);
      expect(param, `dimension \`${dimension}\` is not documented`).toBeDefined();
      expect(param?.style).toBe("form");
      // `?agent=a&agent=b` — OR within a dimension, AND across them.
      expect(param?.explode).toBe(true);
      expect(param?.schema.type).toBe("array");
      expect(param?.schema.items).toEqual({ type: "string", maxLength: 128 });
    }
  });

  it("documents exactly the dimensions the code accepts — no more, no fewer", () => {
    const documented = queryParams
      .map((p) => p.name)
      .filter((name) => !["since", "limit", "wait"].includes(name));
    expect([...documented].sort()).toEqual([...NOTIFICATION_FILTER_DIMENSIONS].sort());
  });

  it("the served embed (GET /api/openapi.json) carries the same params", () => {
    const embedded = JSON.parse(OPENAPI_JSON) as typeof spec;
    const served = embedded.paths[V0_PATH].get?.parameters ?? [];
    expect(served.filter((p) => p.in === "query").map((p) => p.name)).toEqual(
      queryParams.map((p) => p.name),
    );
  });

  it("the checked-in spec is what the generator emits from the contract today", async () => {
    const rebuilt = gen.buildOpenApiDocument(contract, readJson("docs/api/v0-examples.json").examples);
    expect(JSON.stringify(rebuilt, null, 2) + "\n").toBe(
      readFileSync(join(REPO_ROOT, "docs", "api", "openapi.json"), "utf-8"),
    );
  });
});

describe("the declaration cannot rot (lint is not vacuous)", () => {
  const examples = readJson<{ examples: Record<string, unknown> }>(
    "docs/api/v0-examples.json",
  ).examples;

  it("a declared param the operation does not render is a lint failure", () => {
    const doc = JSON.parse(OPENAPI_JSON) as ReturnType<typeof gen.buildOpenApiDocument>;
    const operation = doc.paths[V0_PATH].get as { parameters: QueryParam[] };
    operation.parameters = operation.parameters.filter((p) => p.name !== "wait");
    const problems = gen.lintOpenApiDocument(doc, contract, examples);
    expect(problems.join("\n")).toContain("query parameter `wait` declared on the contract but not rendered");
  });

  it("a duplicate or schema-less declaration is a lint failure", () => {
    const broken: Contract = JSON.parse(JSON.stringify(contract)) as Contract;
    const row = broken.operations.find((op) => op.id === "list-notifications");
    const first = row?.query?.[0] as QueryParam;
    const clone = { ...first };
    row?.query?.push(clone);
    clone.schema = undefined as unknown as QueryParam["schema"];
    const doc = JSON.parse(OPENAPI_JSON) as ReturnType<typeof gen.buildOpenApiDocument>;
    const problems = gen.lintOpenApiDocument(doc, broken, examples).join("\n");
    expect(problems).toContain(`duplicate query parameter \`${first.name}\``);
    expect(problems).toContain(`query parameter \`${first.name}\` has no schema`);
  });

  it("the real contract lints clean", () => {
    const doc = JSON.parse(OPENAPI_JSON) as ReturnType<typeof gen.buildOpenApiDocument>;
    expect(gen.lintOpenApiDocument(doc, contract, examples)).toEqual([]);
  });
});
