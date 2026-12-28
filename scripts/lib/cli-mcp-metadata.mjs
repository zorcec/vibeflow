/**
 * CLI/MCP metadata extraction for the public contract ledger.
 *
 * WHAT: reads the authoritative public sources (CLI command declarations,
 * the generated operation registry, the MCP tool declarations in api-core,
 * the local MCP manifest + its intentional-exception tables, the tool
 * catalog, the v0 contract and the CLI exit codes), cross-checks them, and
 * builds a deterministic ledger + table-driven case manifest.
 *
 * WHY one module for generator + coverage guard: the ledger and its drift
 * check must derive from the same extraction. A separate parser in the
 * guard could agree with a stale ledger while disagreeing with the code.
 * No build output and no network are read: the Zod input schemas are
 * imported straight from the raw-TS api-core module (Node >=22 type
 * stripping), so a metadata edit is caught before a stale dist can launder it.
 *
 * Usage: see scripts/generate-cli-mcp-ledger.mjs and
 * scripts/check-contract-coverage.mjs.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const LIB_DIR = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(LIB_DIR, "..", "..");

const requireCli = createRequire(join(REPO_ROOT, "packages/cli/package.json"));
const ts = requireCli("typescript");

export const SOURCE_PATHS = {
  cliIndex: "packages/cli/src/index.ts",
  operationRegistryGen: "packages/cli/src/core/operation-registry.gen.json",
  exitCodes: "packages/cli/src/core/exit-codes.ts",
  mcpManifest: "packages/cli/src/mcp/manifest.ts",
  mcpTools: "packages/api-core/src/mcp-tools.ts",
  toolCatalog: "packages/cli/tool-catalog.json",
  v0Contract: "docs/api/v0-contract.json",
};

export const OUTPUT_PATHS = {
  ledger: "docs/contracts/cli-mcp-ledger.json",
  cases: "docs/contracts/cli-mcp-cases.json",
  specs: [
    "packages/cli/tests/e2e/contract-cli-help-a.generated.test.ts",
    "packages/cli/tests/e2e/contract-cli-help-b.generated.test.ts",
    "packages/cli/tests/e2e/contract-cli-args-a.generated.test.ts",
    "packages/cli/tests/e2e/contract-cli-args-b.generated.test.ts",
    "packages/cli/tests/e2e/contract-cli-behavior.generated.test.ts",
    "packages/cli/tests/e2e/contract-cli-stateful.generated.test.ts",
    "packages/cli/tests/e2e/contract-mcp.generated.test.ts",
  ],
};

const SPEC_FILES = OUTPUT_PATHS.specs.map((p) => p.split("/").pop());

function abs(rel) {
  return join(REPO_ROOT, rel);
}

export function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

/** Recursively sort object keys so the emitted JSON has one byte-stable order. */
export function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key]);
    return out;
  }
  return value;
}

export function stableJson(value) {
  return JSON.stringify(canonicalize(value), null, 2) + "\n";
}

function parseSource(relPath) {
  const text = readFileSync(abs(relPath), "utf-8");
  return {
    text,
    sf: ts.createSourceFile(abs(relPath), text, ts.ScriptTarget.Latest, true),
  };
}

function stringValue(node) {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isParenthesizedExpression(node)) return stringValue(node.expression);
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    return `${stringValue(node.left) ?? ""}${stringValue(node.right) ?? ""}`;
  }
  return null;
}

function propName(prop) {
  if (!prop?.name) return null;
  if (ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)) {
    return prop.name.text;
  }
  return null;
}

function boolValue(node) {
  if (!node) return null;
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  return null;
}

function objectProperties(obj) {
  const out = new Map();
  for (const p of obj.properties) {
    if (!ts.isPropertyAssignment(p)) continue;
    const key = propName(p);
    if (key) out.set(key, p.initializer);
  }
  return out;
}

function stringArray(node) {
  if (!node || !ts.isArrayLiteralExpression(node)) return null;
  return node.elements.map((e) => stringValue(e)).filter((v) => v !== null);
}

function stringMap(objNode) {
  const out = {};
  for (const [key, init] of objectProperties(objNode)) {
    const value = stringValue(init);
    if (value === null) {
      throw new Error(`non-string metadata value at key ${JSON.stringify(key)}`);
    }
    out[key] = value;
  }
  return out;
}

// ── CLI: index.ts command tree + flag metadata ──────────────────────────────

function parseOptionSpec(spec) {
  const match = spec.match(/--[A-Za-z][\w-]*/);
  if (!match) return null;
  const name = match[0];
  const rest = spec.slice(match.index + name.length);
  const requiredArg = rest.match(/^\s*<([^>]+)>/);
  const optionalArg = rest.match(/^\s*\[([^\]]+)\]/);
  const takesValue = Boolean(requiredArg || optionalArg);
  const valueLabel = requiredArg?.[1] ?? optionalArg?.[1] ?? null;
  return {
    name,
    takesValue,
    ...(takesValue ? { valueOptional: Boolean(optionalArg) } : {}),
    ...(valueLabel ? { valueLabel } : {}),
    required: false,
  };
}

function longFlagOfSpec(spec) {
  return spec.match(/--[A-Za-z][\w-]*/)?.[0] ?? null;
}

function extractCliFromIndex() {
  const { sf } = parseSource(SOURCE_PATHS.cliIndex);
  const varToPath = new Map();
  const commands = new Map();

  const ensure = (path) => {
    if (!commands.has(path)) {
      commands.set(path, {
        flags: new Map(),
        positionals: [],
        description: null,
        hidden: false,
      });
    }
    return commands.get(path);
  };

  const isCommandCall = (node) =>
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "command" &&
    node.arguments.length >= 1 &&
    ts.isStringLiteralLike(node.arguments[0]);

  const baseOf = (call) => {
    const obj = call.expression.expression;
    if (ts.isIdentifier(obj)) {
      if (obj.text === "program") return "";
      return varToPath.get(obj.text) ?? null;
    }
    return null;
  };

  const mergeOption = (rec, opt) => {
    if (!opt) return;
    const prev = rec.flags.get(opt.name) ?? {};
    const merged = { ...prev, ...opt };
    if (prev.choices && !opt.choices) merged.choices = prev.choices;
    rec.flags.set(opt.name, merged);
  };

  const optionsIn = (root, rec) => {
    const visit = (node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const name = node.expression.name.text;
        if (
          (name === "option" || name === "requiredOption") &&
          node.arguments.length >= 1 &&
          ts.isStringLiteralLike(node.arguments[0])
        ) {
          const opt = parseOptionSpec(node.arguments[0].text);
          if (opt) {
            opt.required = name === "requiredOption";
            mergeOption(rec, opt);
          }
        }
        if (name === "choices" && node.arguments.length >= 1) {
          const choices = stringArray(node.arguments[0]);
          // The only .choices() chain wraps a `new Option("--flag <v>", ...)`.
          const newOption = findNewOption(node.expression.expression);
          if (choices && newOption) {
            const spec = stringValue(newOption.arguments?.[0]);
            const opt = spec ? parseOptionSpec(spec) : null;
            if (opt) mergeOption(rec, { ...opt, choices });
          }
        }
        if (name === "description" && node.arguments.length >= 1) {
          const d = stringValue(node.arguments[0]);
          if (d !== null && rec.description === null) rec.description = d;
        }
        if (name === "argument" && node.arguments.length >= 1) {
          const arg = stringValue(node.arguments[0]);
          if (arg !== null) rec.positionals.push(arg);
        }
      }
      if (
        ts.isNewExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "Option" &&
        node.arguments?.length >= 1 &&
        ts.isStringLiteralLike(node.arguments[0])
      ) {
        const opt = parseOptionSpec(node.arguments[0].text);
        if (opt) mergeOption(rec, opt);
      }
      ts.forEachChild(node, visit);
    };
    visit(root);
  };

  const findNewOption = (node) => {
    if (!node) return null;
    if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "Option"
    ) {
      return node;
    }
    let found = null;
    const walk = (n) => {
      if (found) return;
      if (
        ts.isNewExpression(n) &&
        ts.isIdentifier(n.expression) &&
        n.expression.text === "Option"
      ) {
        found = n;
        return;
      }
      ts.forEachChild(n, walk);
    };
    walk(node);
    return found;
  };

  const defineCommand = (call, statementRoot) => {
    const base = baseOf(call);
    if (base === null) return;
    const name = call.arguments[0].text;
    const path = base === "" ? name : `${base} ${name}`;
    const rec = ensure(path);
    if (ts.isVariableDeclaration(statementRoot) && ts.isIdentifier(statementRoot.name)) {
      varToPath.set(statementRoot.name.text, path);
    }
    if (call.arguments[1] && ts.isObjectLiteralExpression(call.arguments[1])) {
      const props = objectProperties(call.arguments[1]);
      rec.hidden = boolValue(props.get("hidden")) === true;
    }
    optionsIn(statementRoot, rec);
  };

  const findCommand = (root) => {
    let found = null;
    const visitInner = (n) => {
      if (found) return;
      if (isCommandCall(n)) {
        found = n;
        return;
      }
      ts.forEachChild(n, visitInner);
    };
    visitInner(root);
    return found;
  };

  const visit = (node) => {
    if (ts.isExpressionStatement(node)) {
      const cmd = findCommand(node);
      if (cmd && baseOf(cmd) !== null) defineCommand(cmd, node);
      return;
    }
    if (ts.isVariableStatement(node) && node.declarationList.declarations.length === 1) {
      const decl = node.declarationList.declarations[0];
      if (decl.initializer) {
        const cmd = findCommand(decl.initializer);
        if (cmd && baseOf(cmd) !== null) defineCommand(cmd, decl);
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  const result = new Map();
  for (const [path, rec] of commands) {
    const flags = [...rec.flags.values()]
      .map((f) => {
        const out = {
          name: f.name,
          takesValue: Boolean(f.takesValue),
          required: Boolean(f.required),
        };
        if (f.takesValue && f.valueOptional) out.valueOptional = true;
        if (f.valueLabel) out.valueLabel = f.valueLabel;
        if (f.choices?.length) out.choices = [...f.choices];
        return out;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    result.set(path, {
      command: path,
      description: rec.description ?? "",
      hidden: rec.hidden === true,
      flags,
      positionals: [...rec.positionals],
    });
  }
  return result;
}

// ── MCP: manifest.ts (local tool manifest + exception tables) ───────────────

function extractManifestFromSource() {
  const { sf } = parseSource(SOURCE_PATHS.mcpManifest);
  let tools = [];
  let intentionallyNotExposed = { commands: {}, flags: {} };
  let mcpOnlyFields = {};

  const visit = (node) => {
    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        if (decl.name.text === "manifest" && ts.isArrayLiteralExpression(decl.initializer)) {
          tools = decl.initializer.elements
            .filter((el) => ts.isObjectLiteralExpression(el))
            .map((el) => {
              const props = objectProperties(el);
              const cliRefNode = props.get("cliRef");
              const annotationsNode = props.get("annotations");
              const cliRefProps = cliRefNode && ts.isObjectLiteralExpression(cliRefNode)
                ? objectProperties(cliRefNode)
                : new Map();
              const annotationProps =
                annotationsNode && ts.isObjectLiteralExpression(annotationsNode)
                  ? objectProperties(annotationsNode)
                  : new Map();
              const annotations = {};
              for (const [k, v] of annotationProps) {
                const b = boolValue(v);
                if (b !== null) annotations[k] = b;
              }
              const inputText = props.get("input")?.getText(sf) ?? "";
              const schemaMatch = inputText.match(/^([A-Za-z0-9_]+)\.shape$/);
              return {
                name: stringValue(props.get("name")),
                title: stringValue(props.get("title")),
                description: stringValue(props.get("description")),
                cliRef: {
                  command: stringValue(cliRefProps.get("command")),
                  flags: stringArray(cliRefProps.get("flags")) ?? [],
                },
                category: stringValue(props.get("category")),
                annotations,
                schemaName: schemaMatch?.[1] ?? null,
                inputExpression: inputText,
              };
            });
        }
        if (
          decl.name.text === "intentionallyNotExposed" &&
          ts.isObjectLiteralExpression(decl.initializer)
        ) {
          const props = objectProperties(decl.initializer);
          const commandsNode = props.get("commands");
          const flagsNode = props.get("flags");
          intentionallyNotExposed = {
            commands:
              commandsNode && ts.isObjectLiteralExpression(commandsNode)
                ? stringMap(commandsNode)
                : {},
            flags:
              flagsNode && ts.isObjectLiteralExpression(flagsNode)
                ? stringMap(flagsNode)
                : {},
          };
        }
        if (
          decl.name.text === "mcpOnlyFields" &&
          ts.isObjectLiteralExpression(decl.initializer)
        ) {
          mcpOnlyFields = stringMap(decl.initializer);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  if (tools.length === 0) throw new Error("manifest.ts: no manifest tools parsed");
  for (const tool of tools) {
    if (!tool.name) throw new Error("manifest.ts: tool without a name");
    if (!tool.title) throw new Error(`manifest.ts: ${tool.name} missing title`);
    if (tool.description === null) throw new Error(`manifest.ts: ${tool.name} missing description`);
    if (!tool.cliRef.command) throw new Error(`manifest.ts: ${tool.name} missing cliRef.command`);
    if (!tool.category) throw new Error(`manifest.ts: ${tool.name} missing category`);
    if (!tool.schemaName) throw new Error(`manifest.ts: ${tool.name} could not resolve input schema (${tool.inputExpression})`);
  }
  return { tools, intentionallyNotExposed, mcpOnlyFields };
}

// ── exit codes ──────────────────────────────────────────────────────────────

function extractExitCodes() {
  const { sf } = parseSource(SOURCE_PATHS.exitCodes);
  let found = null;
  const visit = (node) => {
    if (
      ts.isVariableStatement(node) &&
      node.declarationList.declarations.some(
        (d) => ts.isIdentifier(d.name) && d.name.text === "ExitCode",
      )
    ) {
      for (const decl of node.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || decl.name.text !== "ExitCode") continue;
        let init = decl.initializer;
        while (init && (ts.isAsExpression(init) || ts.isParenthesizedExpression(init))) {
          init = init.expression;
        }
        if (init && ts.isObjectLiteralExpression(init)) {
          const out = {};
          for (const [key, value] of objectProperties(init)) {
            if (ts.isNumericLiteral(value)) out[key] = Number(value.text);
          }
          found = out;
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (!found) throw new Error("exit-codes.ts: could not parse ExitCode");
  return found;
}

// ── v0 contract + operation registry + catalog ──────────────────────────────

function loadV0Contract() {
  const text = readFileSync(abs(SOURCE_PATHS.v0Contract), "utf-8");
  const raw = JSON.parse(text);
  const operations = (raw.operations ?? [])
    .map((op) => ({
      id: op.id,
      method: op.method,
      v0Path: op.v0Path,
      scope: op.scope,
      localBacked: op.local !== null && op.local !== undefined,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const localOnly = (raw.localOnly ?? [])
    .map((row) => ({ method: row.method, path: row.path, reason: row.reason }))
    .sort((a, b) => `${a.method} ${a.path}`.localeCompare(`${b.method} ${b.path}`));
  const nonApiCarveOuts = (raw.nonApiCarveOuts ?? [])
    .map((row) => ({ prefix: row.prefix, reason: row.reason }))
    .sort((a, b) => a.prefix.localeCompare(b.prefix));
  return {
    fileSha256: sha256(text),
    summary: {
      operationCount: operations.length,
      localBackedCount: operations.filter((o) => o.localBacked).length,
      localOnlyCount: localOnly.length,
      nonApiCarveOutCount: nonApiCarveOuts.length,
    },
    operations,
    localOnly,
    nonApiCarveOuts,
  };
}

function loadJsonSource(relPath) {
  const text = readFileSync(abs(relPath), "utf-8");
  return { text, value: JSON.parse(text) };
}

// ── schema helpers ──────────────────────────────────────────────────────────

function schemaToJsonSchema(schema) {
  if (!schema || typeof schema.toJSONSchema !== "function") {
    throw new Error("MCP input schema is not a Zod v4 schema with toJSONSchema()");
  }
  const json = schema.toJSONSchema({ io: "input", target: "draft-7" });
  // The local server registers every tool with `<Input>.strict()`, so the
  // wire schema carries additionalProperties:false. Zod's input-target
  // conversion omits it; adding it here matches tools/list byte-for-byte.
  return canonicalize({ ...json, additionalProperties: false });
}

function wrongTypeFor(type) {
  switch (type) {
    case "string":
      return 123;
    case "integer":
    case "number":
      return "not-a-number";
    case "boolean":
      return "not-a-boolean";
    case "array":
      return "not-an-array";
    case "object":
      return "not-an-object";
    default:
      return 123;
  }
}

function sampleFor(name, prop) {
  if (!prop) return "contract-probe";
  if (Array.isArray(prop.enum) && prop.enum.length > 0) return prop.enum[0];
  if (prop.type === "string") {
    if (prop.format === "uri" || /url$/i.test(name)) return "http://127.0.0.1:1/contract";
    if (name === "contentB64") return "aGk=";
    if (name === "filename") return "contract-probe.md";
    if (name === "id" || /Id$/.test(name)) return "00000000000000000000000000000000";
    if (name === "since") return "1970-01-01T00:00:00.000Z";
    if (Number.isInteger(prop.minLength) && prop.minLength > 1) {
      return "x".repeat(prop.minLength);
    }
    return "contract-probe";
  }
  if (prop.type === "integer" || prop.type === "number") {
    if (typeof prop.minimum === "number") return prop.minimum;
    if (typeof prop.maximum === "number") return prop.maximum;
    return 1;
  }
  if (prop.type === "boolean") return false;
  if (prop.type === "array") {
    const count = Number.isInteger(prop.minItems) ? prop.minItems : 0;
    const item = sampleFor(`${name}Item`, prop.items ?? { type: "string" });
    return Array.from({ length: count }, () => item);
  }
  if (prop.type === "object") {
    const out = {};
    for (const req of prop.required ?? []) {
      out[req] = sampleFor(req, prop.properties?.[req]);
    }
    return out;
  }
  return "contract-probe";
}

function sampleArgsFromSchema(schema) {
  const out = {};
  for (const req of schema.required ?? []) {
    out[req] = sampleFor(req, schema.properties?.[req]);
  }
  return out;
}

function buildSchemaProbes(schema) {
  const valid = sampleArgsFromSchema(schema);
  const probes = [];
  probes.push({
    label: "unknown-field",
    args: { ...valid, __contractUnknownField: true },
  });
  for (const req of [...(schema.required ?? [])].sort()) {
    const args = { ...valid };
    delete args[req];
    probes.push({ label: `missing-required:${req}`, args });
  }
  for (const name of Object.keys(schema.properties ?? {}).sort()) {
    const prop = schema.properties[name];
    if (prop.type) {
      probes.push({
        label: `type:${name}`,
        args: { ...valid, [name]: wrongTypeFor(prop.type) },
      });
    }
    if (Array.isArray(prop.enum) && prop.enum.length > 0) {
      probes.push({
        label: `enum:${name}`,
        args: { ...valid, [name]: "__contract_invalid_enum__" },
      });
    }
    if (typeof prop.minimum === "number") {
      probes.push({
        label: `min:${name}`,
        args: { ...valid, [name]: prop.minimum - 1 },
      });
    }
    if (typeof prop.maximum === "number") {
      probes.push({
        label: `max:${name}`,
        args: { ...valid, [name]: prop.maximum + 1 },
      });
    }
    if (typeof prop.minLength === "number" && prop.minLength > 0) {
      probes.push({
        label: `minLength:${name}`,
        args: { ...valid, [name]: "x".repeat(prop.minLength - 1) },
      });
    }
    if (typeof prop.maxLength === "number") {
      probes.push({
        label: `maxLength:${name}`,
        args: { ...valid, [name]: "x".repeat(prop.maxLength + 1) },
      });
    }
    if (typeof prop.minItems === "number") {
      probes.push({
        label: `minItems:${name}`,
        args: { ...valid, [name]: [] },
      });
    }
    if (typeof prop.maxItems === "number") {
      const item = sampleFor(`${name}Item`, prop.items ?? { type: "string" });
      probes.push({
        label: `maxItems:${name}`,
        args: {
          ...valid,
          [name]: Array.from({ length: prop.maxItems + 1 }, () => item),
        },
      });
    }
    if (prop.format === "uri") {
      probes.push({
        label: `format:${name}`,
        args: { ...valid, [name]: "not-a-uri" },
      });
    }
    if (prop.type === "array" && prop.items?.type && !Array.isArray(prop.items.enum)) {
      probes.push({
        label: `items:${name}`,
        args: { ...valid, [name]: [wrongTypeFor(prop.items.type)] },
      });
    }
  }
  return probes;
}

// ── metadata collection + invariants ────────────────────────────────────────

export async function collectMetadata() {
  const cliFromIndex = extractCliFromIndex();
  const manifestSource = extractManifestFromSource();
  const registry = loadJsonSource(SOURCE_PATHS.operationRegistryGen).value;
  const catalog = loadJsonSource(SOURCE_PATHS.toolCatalog).value;
  const exitCodes = extractExitCodes();
  const v0Contract = loadV0Contract();

  const apiCore = await import(
    pathToFileURL(abs(SOURCE_PATHS.mcpTools)).href
  );
  const declarations = (apiCore.MCP_TOOL_DECLARATIONS ?? []).map((d) => ({
    name: d.name,
    title: d.title,
    description: d.description,
    cliRef: { command: d.cliRef.command, flags: [...d.cliRef.flags] },
    category: d.category,
    annotations: { ...d.annotations },
  }));
  const declarationsByName = new Map(declarations.map((d) => [d.name, d]));
  const cliOnlyMcpTools = [...(apiCore.CLI_ONLY_MCP_TOOLS ?? [])];
  const hostedNames = new Set(
    (apiCore.HOSTED_MCP_TOOL_DECLARATIONS ?? []).map((d) => d.name),
  );

  const manifestTools = manifestSource.tools;
  const manifestByName = new Map(manifestTools.map((t) => [t.name, t]));
  const inputSchemas = new Map();
  for (const tool of manifestTools) {
    const schema = apiCore[tool.schemaName];
    const json = schemaToJsonSchema(schema);
    inputSchemas.set(tool.name, json);
  }

  return {
    cliFromIndex,
    manifestSource,
    registry,
    catalog,
    exitCodes,
    v0Contract,
    apiCore: {
      declarations,
      declarationsByName,
      cliOnlyMcpTools,
      hostedNames,
    },
    manifestTools,
    manifestByName,
    inputSchemas,
  };
}

function compareSorted(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Cross-check every public source against the others. Returns a list of
 * hard failures (empty when clean). A failure here is a real metadata
 * inconsistency, not a formatting preference.
 */
export function crossCheck(meta) {
  const problems = [];
  const { cliFromIndex, registry, manifestTools, inputSchemas, apiCore } = meta;

  // 1. generated operation registry must agree with the live index.ts tree.
  const registryCommands = registry.commands ?? {};
  const indexPaths = [...cliFromIndex.keys()].sort();
  const regPaths = Object.keys(registryCommands).sort();
  if (!compareSorted(indexPaths, regPaths)) {
    problems.push(
      `operation-registry.gen.json commands disagree with index.ts: only-registry=${regPaths.filter((p) => !cliFromIndex.has(p)).join(",") || "none"} only-index=${indexPaths.filter((p) => !registryCommands[p]).join(",") || "none"} (run node packages/cli/scripts/generate-operation-registry.mjs)`,
    );
  }
  for (const path of indexPaths) {
    const reg = registryCommands[path];
    if (!reg) continue;
    const parsed = cliFromIndex.get(path);
    const parsedFlags = parsed.flags.map((f) => f.name).sort();
    const regFlags = [...(reg.flags ?? [])].sort();
    if (!compareSorted(parsedFlags, regFlags)) {
      problems.push(
        `operation-registry.gen.json flags for "${path}" disagree with index.ts: only-registry=${regFlags.filter((f) => !parsedFlags.includes(f)).join(",") || "none"} only-index=${parsedFlags.filter((f) => !regFlags.includes(f)).join(",") || "none"}`,
      );
    }
    if (!compareSorted(parsed.positionals, reg.positionals ?? [])) {
      problems.push(
        `operation-registry.gen.json positionals for "${path}" disagree with index.ts: registry=${JSON.stringify(reg.positionals)} index=${JSON.stringify(parsed.positionals)}`,
      );
    }
  }

  // 2. registry tools must agree with the local manifest + schemas.
  const regTools = registry.tools ?? {};
  const manifestNames = manifestTools.map((t) => t.name).sort();
  if (!compareSorted(Object.keys(regTools).sort(), manifestNames)) {
    problems.push(
      `operation-registry.gen.json tools disagree with manifest: registry-only=${Object.keys(regTools).filter((n) => !meta.manifestByName.has(n)).join(",") || "none"} manifest-only=${manifestNames.filter((n) => !regTools[n]).join(",") || "none"}`,
    );
  }
  for (const tool of manifestTools) {
    const reg = regTools[tool.name];
    if (!reg) continue;
    if (reg.cliCommand !== tool.cliRef.command || !compareSorted([...reg.cliFlags].sort(), [...tool.cliRef.flags].sort())) {
      problems.push(
        `operation-registry.gen.json cliRef for MCP tool ${tool.name} disagrees with manifest.ts`,
      );
    }
    const schema = inputSchemas.get(tool.name);
    const schemaFields = Object.keys(schema?.properties ?? {}).sort();
    if (!compareSorted([...(reg.inputFields ?? [])].sort(), schemaFields)) {
      problems.push(
        `operation-registry.gen.json inputFields for MCP tool ${tool.name} disagree with ${tool.schemaName}`,
      );
    }
  }

  // 3. tool-catalog.json is projected from the manifest.
  const catalogExpected = manifestTools.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    cliCommand: t.cliRef.command,
    cliFlags: [...t.cliRef.flags],
  }));
  const catalogActual = Array.isArray(meta.catalog) ? meta.catalog : [];
  if (!compareSorted(catalogActual, catalogExpected)) {
    problems.push(
      "packages/cli/tool-catalog.json is out of sync with packages/cli/src/mcp/manifest.ts (regenerate the catalog projection)",
    );
  }

  // 4. every manifest tool resolves to a real CLI command/flag + schema.
  const cliCommands = [...cliFromIndex.values()];
  const cliByCommand = new Map(cliCommands.map((c) => [c.command, c]));
  for (const tool of manifestTools) {
    const cmd = cliByCommand.get(tool.cliRef.command);
    if (!cmd) {
      problems.push(`MCP tool ${tool.name} cliRef.command "${tool.cliRef.command}" is not a real CLI command`);
      continue;
    }
    const flagNames = new Set(cmd.flags.map((f) => f.name));
    for (const flag of tool.cliRef.flags) {
      if (!flagNames.has(flag)) {
        problems.push(`MCP tool ${tool.name} cliRef flag "${tool.cliRef.command} ${flag}" does not exist in CLI metadata`);
      }
    }
    const schema = inputSchemas.get(tool.name);
    if (tool.annotations.readOnlyHint === false) {
      if (!schema?.properties?.dryRun) {
        problems.push(`MCP mutating tool ${tool.name} declares no dryRun input for a safe contract preview`);
      }
    }
  }

  // 5. CLI commands: exposed via cliRef or deliberately classified.
  const mappedCommands = new Set(manifestTools.map((t) => t.cliRef.command));
  const notExposed = meta.manifestSource.intentionallyNotExposed;
  for (const cmd of cliCommands) {
    const mapped = mappedCommands.has(cmd.command);
    const reason = notExposed.commands[cmd.command];
    if (!mapped && !reason) {
      problems.push(`CLI command "${cmd.command}" has neither an MCP cliRef nor an intentionallyNotExposed.commands reason`);
    }
  }
  // 5b. every flag on a mapped command is either named by an MCP cliRef or
  // deliberately classified with a reason — no silently unclassified option.
  for (const cmd of cliCommands) {
    if (!mappedCommands.has(cmd.command)) continue;
    const cliRefFlags = new Set();
    for (const tool of manifestTools) {
      if (tool.cliRef.command !== cmd.command) continue;
      for (const flag of tool.cliRef.flags) cliRefFlags.add(flag);
    }
    for (const flag of cmd.flags) {
      const key = `${cmd.command} ${flag.name}`;
      if (!cliRefFlags.has(flag.name) && !(key in notExposed.flags)) {
        problems.push(`CLI flag "${key}" on a mapped command is neither in any MCP cliRef nor classified in intentionallyNotExposed.flags`);
      }
    }
  }
  for (const [command, reason] of Object.entries(notExposed.commands)) {
    if (!cliByCommand.has(command)) {
      problems.push(`intentionallyNotExposed.commands entry "${command}" does not resolve to a real CLI command`);
    }
    if (reason.trim().length < 10) {
      problems.push(`intentionallyNotExposed.commands entry "${command}" needs a real reason`);
    }
  }
  for (const [key, reason] of Object.entries(notExposed.flags)) {
    const split = key.lastIndexOf(" --");
    if (split <= 0) {
      problems.push(`intentionallyNotExposed.flags key "${key}" is not "<command> --<flag>"`);
      continue;
    }
    const command = key.slice(0, split);
    const flag = key.slice(split + 1);
    const cmd = cliByCommand.get(command);
    if (!cmd || !cmd.flags.some((f) => f.name === flag)) {
      problems.push(`intentionallyNotExposed.flags entry "${key}" does not resolve to a real command flag`);
    }
    if (reason.trim().length < 10) {
      problems.push(`intentionallyNotExposed.flags entry "${key}" needs a real reason`);
    }
  }
  for (const [key, reason] of Object.entries(meta.manifestSource.mcpOnlyFields)) {
    const dot = key.indexOf(".");
    const toolName = dot > 0 ? key.slice(0, dot) : null;
    const field = dot > 0 ? key.slice(dot + 1) : null;
    const tool = toolName ? meta.manifestByName.get(toolName) : null;
    const schema = toolName ? inputSchemas.get(toolName) : null;
    if (!tool || !field || !schema?.properties?.[field]) {
      problems.push(`mcpOnlyFields entry "${key}" does not resolve to a real tool input field`);
    }
    if (reason.trim().length < 10) {
      problems.push(`mcpOnlyFields entry "${key}" needs a real reason`);
    }
  }

  // 6. MCP local-only classification is a declared partition, not implicit.
  for (const name of apiCore.cliOnlyMcpTools) {
    if (!meta.manifestByName.has(name)) {
      problems.push(`CLI_ONLY_MCP_TOOLS entry "${name}" is not a manifest tool`);
    }
  }
  for (const decl of apiCore.declarations) {
    if (!meta.manifestByName.has(decl.name)) {
      problems.push(`MCP_TOOL_DECLARATIONS entry "${decl.name}" is not a manifest tool`);
    }
  }
  for (const tool of manifestTools) {
    const inDeclarations = apiCore.declarationsByName.has(tool.name);
    const cliOnly = apiCore.cliOnlyMcpTools.includes(tool.name);
    if (!inDeclarations && !cliOnly) {
      problems.push(`MCP tool ${tool.name} is absent from MCP_TOOL_DECLARATIONS and not declared in CLI_ONLY_MCP_TOOLS`);
    }
    if (apiCore.hostedNames.has(tool.name) === cliOnly) {
      problems.push(`MCP tool ${tool.name} hosted/local-only classification disagrees with CLI_ONLY_MCP_TOOLS`);
    }
  }
  if (apiCore.hostedNames.size + apiCore.cliOnlyMcpTools.filter((n) => apiCore.declarationsByName.has(n)).length !== apiCore.declarations.length) {
    problems.push("HOSTED_MCP_TOOL_DECLARATIONS is not the declared CLI_ONLY partition of MCP_TOOL_DECLARATIONS");
  }

  // 7. exit codes + v0 contract basics.
  const requiredExitCodes = ["SUCCESS", "GENERAL", "USAGE", "NOT_FOUND", "AUTH", "CONFLICT"];
  for (const key of requiredExitCodes) {
    if (typeof meta.exitCodes[key] !== "number") {
      problems.push(`exit-codes.ts is missing numeric ExitCode.${key}`);
    }
  }
  if (new Set(meta.v0Contract.operations.map((o) => o.id)).size !== meta.v0Contract.operations.length) {
    problems.push("v0-contract.json has duplicate operation ids");
  }

  return problems;
}

// ── ledger build ────────────────────────────────────────────────────────────

const CLI_HAPPY_PROBES = {
  tasks: { args: ["--json"], expect: "json-envelope", check: "tasks-list-empty" },
  openapi: { args: [], expect: "openapi-json" },
  changelog: { args: [], expect: "text", contains: "What's new" },
  telemetry: { args: ["--status"], expect: "text", contains: "Telemetry status" },
  "auth status": { args: [], expect: "text", contains: "Project:" },
  status: { args: [], expect: "text", contains: "Project:" },
  "agents list": { args: ["--json"], expect: "json-raw", check: "agents-list-array" },
  "agents brief": { args: ["--json"], expect: "json-raw", check: "brief-object" },
  notifications: { args: ["--json"], expect: "json-envelope", check: "notifications-empty" },
};

export function cliHappyProbe(command) {
  return CLI_HAPPY_PROBES[command] ?? null;
}

export function buildLedger(meta) {
  const { cliFromIndex, registry, manifestTools, inputSchemas, apiCore } = meta;
  const notExposed = meta.manifestSource.intentionallyNotExposed;
  const registryRows = registry.registry ?? {};
  const toolByCommand = new Map();
  for (const tool of manifestTools) {
    if (!toolByCommand.has(tool.cliRef.command)) toolByCommand.set(tool.cliRef.command, []);
    toolByCommand.get(tool.cliRef.command).push(tool.name);
  }
  for (const list of toolByCommand.values()) list.sort();

  const cliEntries = [...cliFromIndex.values()]
    .sort((a, b) => a.command.localeCompare(b.command))
    .map((cmd) => {
      const mappedTools = toolByCommand.get(cmd.command) ?? [];
      const exclusionReason = notExposed.commands[cmd.command] ?? null;
      const operationIds = Object.keys(registryRows)
        .filter((opId) => {
          const row = registryRows[opId];
          return (row.cli ?? []).some(
            (entry) => entry === cmd.command || entry.startsWith(`${cmd.command} --`),
          );
        })
        .sort();
      const cliRefFlags = new Set();
      for (const toolName of mappedTools) {
        const tool = meta.manifestByName.get(toolName);
        for (const flag of tool?.cliRef?.flags ?? []) cliRefFlags.add(flag);
      }
      const flagExclusions = {};
      for (const flag of cmd.flags) {
        const key = `${cmd.command} ${flag.name}`;
        if (Object.prototype.hasOwnProperty.call(notExposed.flags, key)) {
          flagExclusions[flag.name] = notExposed.flags[key];
        }
      }
      return {
        id: `cli:${cmd.command}`,
        testId: `contract.cli-${cmd.command.replace(/\s+/g, "-")}`,
        kind: "cli",
        command: cmd.command,
        description: cmd.description,
        hidden: cmd.hidden,
        flags: cmd.flags,
        positionals: cmd.positionals,
        mcpTools: mappedTools,
        cliRefFlags: [...cliRefFlags].sort(),
        exclusion: exclusionReason
          ? {
              kind: mappedTools.length > 0 ? "mapped-with-cli-only-surface" : "cli-only",
              reason: exclusionReason,
            }
          : { kind: mappedTools.length > 0 ? "mcp-exposed" : "unclassified", reason: null },
        flagExclusions,
        operationIds,
      };
    });

  const mcpEntries = [...manifestTools]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((tool) => {
      const schema = inputSchemas.get(tool.name);
      const declaration = apiCore.declarationsByName.get(tool.name) ?? null;
      const cliOnly = apiCore.cliOnlyMcpTools.includes(tool.name);
      const operationRows = Object.keys(registryRows)
        .filter((opId) => (registryRows[opId].mcpTools ?? []).includes(tool.name))
        .sort()
        .map((opId) => ({
          id: opId,
          mode: registryRows[opId].mode ?? null,
          requirement: registryRows[opId].requirement ?? null,
          mapping: registryRows[opId].mapping ?? null,
        }));
      const declarationParity = declaration
        ? {
            present: true,
            titleMatches: declaration.title === tool.title,
            descriptionMatches: declaration.description === tool.description,
            cliRefMatches:
              declaration.cliRef.command === tool.cliRef.command &&
              compareSorted(
                [...declaration.cliRef.flags].sort(),
                [...tool.cliRef.flags].sort(),
              ),
            annotationsMatches: compareSorted(declaration.annotations, tool.annotations),
            categoryMatches: declaration.category === tool.category,
          }
        : { present: false };
      return {
        id: `mcp:${tool.name}`,
        testId: `contract.mcp-${tool.name}`,
        kind: "mcp",
        tool: tool.name,
        title: tool.title,
        descriptionSha256: sha256(tool.description),
        category: tool.category,
        annotations: tool.annotations,
        inputSchema: schema,
        cliRef: tool.cliRef,
        cliOnly,
        hostedExposed: apiCore.hostedNames.has(tool.name),
        declaredInApiCore: Boolean(declaration),
        declarationParity,
        operationRows,
      };
    });

  return {
    schemaVersion: 1,
    generator: "scripts/generate-cli-mcp-ledger.mjs",
    sources: {
      cliIndex: { path: SOURCE_PATHS.cliIndex, metadataSha256: sha256(stableJson([...cliFromIndex.values()].sort((a, b) => a.command.localeCompare(b.command)))) },
      operationRegistryGen: { path: SOURCE_PATHS.operationRegistryGen, metadataSha256: sha256(stableJson(meta.registry)) },
      exitCodes: { path: SOURCE_PATHS.exitCodes, metadataSha256: sha256(stableJson(meta.exitCodes)) },
      mcpManifest: {
        path: SOURCE_PATHS.mcpManifest,
        metadataSha256: sha256(
          stableJson({
            tools: [...manifestTools].sort((a, b) => a.name.localeCompare(b.name)),
            intentionallyNotExposed: { commands: { ...notExposed.commands }, flags: { ...notExposed.flags } },
            mcpOnlyFields: { ...meta.manifestSource.mcpOnlyFields },
          }),
        ),
      },
      mcpTools: {
        path: SOURCE_PATHS.mcpTools,
        metadataSha256: sha256(
          stableJson({
            declarations: [...apiCore.declarations].sort((a, b) => a.name.localeCompare(b.name)),
            cliOnlyMcpTools: [...apiCore.cliOnlyMcpTools].sort(),
            hostedToolNames: [...apiCore.hostedNames].sort(),
            inputSchemas: Object.fromEntries([...inputSchemas.entries()].sort(([a], [b]) => a.localeCompare(b))),
          }),
        ),
      },
      toolCatalog: { path: SOURCE_PATHS.toolCatalog, metadataSha256: sha256(stableJson(meta.catalog)) },
      v0Contract: { path: SOURCE_PATHS.v0Contract, fileSha256: meta.v0Contract.fileSha256 },
    },
    exitCodes: meta.exitCodes,
    summary: {
      cliCommands: cliEntries.length,
      cliFlags: cliEntries.reduce((sum, e) => sum + e.flags.length, 0),
      mcpTools: mcpEntries.length,
      mcpInputFields: mcpEntries.reduce(
        (sum, e) => sum + Object.keys(e.inputSchema.properties ?? {}).length,
        0,
      ),
      intentionallyNotExposedCommands: Object.keys(notExposed.commands).length,
      intentionallyNotExposedFlags: Object.keys(notExposed.flags).length,
      mcpOnlyFields: Object.keys(meta.manifestSource.mcpOnlyFields).length,
      cliOnlyMcpTools: apiCore.cliOnlyMcpTools.length,
      v0Operations: meta.v0Contract.summary.operationCount,
    },
    v0Contract: meta.v0Contract,
    classifications: {
      intentionallyNotExposed: {
        commands: notExposed.commands,
        flags: notExposed.flags,
      },
      mcpOnlyFields: meta.manifestSource.mcpOnlyFields,
      cliOnlyMcpTools: [...apiCore.cliOnlyMcpTools].sort(),
      declaredInApiCoreMissing: manifestTools
        .filter((t) => !apiCore.declarationsByName.has(t.name))
        .map((t) => t.name)
        .sort(),
      declarationParity: Object.fromEntries(
        mcpEntries.map((e) => [e.tool, e.declarationParity]),
      ),
    },
    entries: [...cliEntries, ...mcpEntries],
  };
}

// ── cases build ─────────────────────────────────────────────────────────────

const MCP_REQUIRED_KINDS = ["mcp-tools-list", "mcp-invalid-args", "mcp-call", "mcp-cli-ref"];

function requiredSatisfyArgs(entry) {
  const args = [];
  for (const p of entry.positionals) {
    if (/^<[^>]+>$/.test(p)) args.push("contract-probe");
  }
  for (const flag of entry.flags) {
    if (flag.required && flag.takesValue) {
      const value = flag.choices?.[0] ?? "contract-probe";
      args.push(flag.name, value);
    }
  }
  return args;
}

export function requiredCaseKinds(entry, ledger) {
  const kinds = [];
  if (entry.kind === "cli") {
    kinds.push("cli-help", "cli-unknown-flag");
    if (entry.positionals.some((p) => /^<[^>]+>$/.test(p)) || entry.flags.some((f) => f.required)) {
      kinds.push("cli-missing-required");
    }
    if (entry.flags.some((f) => f.takesValue && !f.valueOptional)) {
      kinds.push("cli-missing-value");
    }
    if (entry.flags.some((f) => f.choices?.length)) {
      kinds.push("cli-invalid-choice");
    }
    if (cliHappyProbe(entry.command)) kinds.push("cli-happy");
    if (entry.command === "tasks") {
      kinds.push("cli-lifecycle", "cli-exit-codes", "cli-parity");
    }
    if (entry.command === "mcp") kinds.push("cli-mcp-stdio");
    if (entry.command === "openapi") kinds.push("cli-v0-openapi");
    if (entry.command === "verify") kinds.push("cli-refusal-envelope");
  } else {
    kinds.push(...MCP_REQUIRED_KINDS);
    if (entry.tool === "create_task") kinds.push("mcp-lifecycle");
  }
  return kinds;
}

export function buildCases(ledger) {
  const cases = [];
  const add = (entry, kind, titleSuffix, payload = {}) => {
    cases.push({
      id: `${entry.id}::${kind}`,
      entryId: entry.id,
      testId: entry.testId,
      title: `[${entry.testId}] ${titleSuffix}`,
      kind,
      ...payload,
    });
  };

  for (const entry of ledger.entries) {
    if (entry.kind === "cli") {
      add(entry, "cli-help", "--help renders the command and every flagged option", {
        command: entry.command,
        flags: entry.flags.map((f) => f.name),
      });
      add(entry, "cli-unknown-flag", "an unknown option is refused without running the command", {
        args: [
          ...entry.command.split(" "),
          ...requiredSatisfyArgs(entry),
          "--contract-unknown-option",
        ],
      });
      if (requiredCaseKinds(entry, ledger).includes("cli-missing-required")) {
        add(entry, "cli-missing-required", "missing required arguments or options are refused", {
          command: entry.command,
        });
      }
      if (requiredCaseKinds(entry, ledger).includes("cli-missing-value")) {
        const flag = entry.flags.find((f) => f.takesValue && !f.valueOptional);
        add(entry, "cli-missing-value", `a value flag (${flag.name}) without a value is refused`, {
          args: [...entry.command.split(" "), flag.name],
        });
      }
      if (requiredCaseKinds(entry, ledger).includes("cli-invalid-choice")) {
        const flag = entry.flags.find((f) => f.choices?.length);
        add(entry, "cli-invalid-choice", `an off-list choice for ${flag.name} is refused`, {
          args: [...entry.command.split(" "), flag.name, "__contract_invalid_choice__"],
          allowed: flag.choices,
        });
      }
      const happy = cliHappyProbe(entry.command);
      if (happy) {
        add(entry, "cli-happy", "safe read-only happy path keeps stdout pure", {
          command: entry.command,
          args: happy.args,
          expect: happy.expect,
          ...(happy.check ? { check: happy.check } : {}),
          ...(happy.contains ? { contains: happy.contains } : {}),
        });
      }
      if (entry.command === "tasks") {
        add(entry, "cli-lifecycle", "stateful CRUD lifecycle reads back and cleans up", {});
        add(entry, "cli-exit-codes", "semantic JSON envelopes and exit codes follow exit-codes.ts", {
          exitCodes: ledger.exitCodes,
        });
        add(entry, "cli-parity", "CLI and MCP agree across shared task operations", {
          sharedTools: ledger.entries
            .filter((e) => e.kind === "mcp" && e.cliRef.command === "tasks")
            .map((e) => e.tool)
            .sort(),
        });
      }
      if (entry.command === "mcp") {
        add(entry, "cli-mcp-stdio", "spawned stdio server answers initialize and tools/list with pure frames", {
          mcpToolCount: ledger.entries.filter((e) => e.kind === "mcp").length,
        });
      }
      if (entry.command === "openapi") {
        add(entry, "cli-v0-openapi", "bundled OpenAPI document matches the v0 contract operation count", {
          v0OperationCount: ledger.v0Contract.summary.operationCount,
        });
      }
      if (entry.command === "verify") {
        add(entry, "cli-refusal-envelope", "unknown task refusal is a JSON envelope on stderr with a clean stdout", {});
      }
    } else {
      const schema = entry.inputSchema;
      add(entry, "mcp-tools-list", "tools/list declares title, schema, and annotations", {
        tool: entry.tool,
      });
      add(entry, "mcp-invalid-args", "schema-derived invalid inputs are refused with -32602", {
        tool: entry.tool,
        probes: buildSchemaProbes(schema),
      });
      const sample = sampleArgsFromSchema(schema);
      const callArgs = entry.annotations.readOnlyHint === true
        ? sample
        : { ...sample, dryRun: true };
      add(entry, "mcp-call", `real ${entry.annotations.readOnlyHint ? "read-only" : "dry-run"} tools/call returns JSON`, {
        tool: entry.tool,
        args: callArgs,
        mode: entry.annotations.readOnlyHint ? "read-only" : "dry-run",
      });
      add(entry, "mcp-cli-ref", "cliRef command and flags exist in the live CLI help", {
        tool: entry.tool,
        cliCommand: entry.cliRef.command,
        cliFlags: entry.cliRef.flags,
      });
      if (entry.tool === "create_task") {
        add(entry, "mcp-lifecycle", "stateful CRUD lifecycle creates, updates, comments, attaches and claims", {
          tool: entry.tool,
        });
      }
    }
  }

  // Assign generated spec files deterministically: the spawn-heavy CLI lists
  // split across two files each so the work parallelises through the existing
  // fork pool; stateful cases sit in their own file; the small behavior set
  // (happy reads, stdio handshake, OpenAPI) and MCP stay together.
  const spread = (list, files) => {
    list.forEach((c, i) => {
      c.file = files[i % files.length];
    });
  };
  spread(
    cases.filter((c) => c.kind === "cli-help"),
    [SPEC_FILES[0], SPEC_FILES[1]],
  );
  spread(
    cases.filter((c) =>
      ["cli-unknown-flag", "cli-missing-required", "cli-missing-value", "cli-invalid-choice"].includes(c.kind),
    ),
    [SPEC_FILES[2], SPEC_FILES[3]],
  );
  for (const c of cases) {
    if (c.file) continue;
    if (c.kind.startsWith("mcp-")) c.file = SPEC_FILES[6];
    else if (["cli-lifecycle", "cli-exit-codes", "cli-parity"].includes(c.kind)) {
      c.file = SPEC_FILES[5];
    } else c.file = SPEC_FILES[4];
  }

  const counts = {};
  for (const c of cases) counts[c.file] = (counts[c.file] ?? 0) + 1;
  return {
    schemaVersion: 1,
    generator: "scripts/generate-cli-mcp-ledger.mjs",
    ledger: OUTPUT_PATHS.ledger,
    files: [...SPEC_FILES],
    counts,
    cases,
  };
}

export function renderSpec(fileName) {
  return `// AUTO-GENERATED by scripts/generate-cli-mcp-ledger.mjs — do not edit by hand.
// Regenerate with: node scripts/generate-cli-mcp-ledger.mjs
// Contract cases are defined in docs/contracts/cli-mcp-cases.json and
// executed through the real-subprocess harness in ./contract-harness.js.
import { afterAll, it } from "vitest";
import {
  cleanupContractHarness,
  loadContractCases,
  runContractCase,
} from "./contract-harness.js";

const cases = loadContractCases().cases.filter((c) => c.file === ${JSON.stringify(fileName)});

afterAll(async () => {
  await cleanupContractHarness();
});

for (const contractCase of cases) {
  it(contractCase.title, async () => {
    await runContractCase(contractCase);
  }, contractCase.timeoutMs ?? 30_000);
}
`;
}

/** Compute every generated output as { relativePath -> contents }. */
export async function generateOutputs() {
  const meta = await collectMetadata();
  const problems = crossCheck(meta);
  if (problems.length > 0) {
    const error = new Error(
      `CLI/MCP metadata cross-check failed:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
    );
    error.problems = problems;
    throw error;
  }
  const ledger = buildLedger(meta);
  const cases = buildCases(ledger);
  const outputs = new Map();
  outputs.set(OUTPUT_PATHS.ledger, stableJson(ledger));
  outputs.set(OUTPUT_PATHS.cases, stableJson(cases));
  for (const rel of OUTPUT_PATHS.specs) {
    outputs.set(rel, renderSpec(rel.split("/").pop()));
  }
  return { ledger, cases, outputs };
}
