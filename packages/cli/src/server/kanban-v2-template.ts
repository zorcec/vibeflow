import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { KANBAN_CSS } from "./kanban-css.gen.js";
import { KANBAN_V2_CSS } from "./kanban-v2-css.gen.js";
import { KANBAN_V2_BUNDLE } from "./kanban-v2-bundle.gen.js";
import { getCurrentUserId } from "../core/tasks.js";
import {
  isKanbanDevMode,
  type KanbanOptions,
  KANBAN_RELOAD_MESSAGE_TYPE,
  warnIfBundleStale,
  type BundleFileMtime,
} from "./kanban-template.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/** Dev-mode v2 bundle asset route (no-store, same live-reload scheme as v1). */
export const KANBAN_V2_DEV_BUNDLE_ROUTE = "/__vibeflow__/kanban-v2-dev.js";
/** Opt-in path override for tests/embedded hosts. */
export const KANBAN_V2_DEV_BUNDLE_PATH_ENV_VAR =
  "VIBEFLOW_KANBAN_V2_DEV_BUNDLE";

export const KANBAN_V2_DEV_BUNDLE_MISSING =
  "[vibeflow] kanban v2 dev mode: no built v2 bundle found on disk — run " +
  "`pnpm --filter @vibeflow-tools/cli run build` (or `dev`) and keep it " +
  "running alongside the dev server. Refusing to serve a stale/missing bundle.";

/** Resolve the on-disk dev v2 bundle path, or null when not built yet. */
export function resolveKanbanV2DevBundlePath(): string | null {
  const override = process.env[KANBAN_V2_DEV_BUNDLE_PATH_ENV_VAR]?.trim();
  if (override) return override;
  const found = [
    join(__dirname, "..", "client", "kanban-v2-browser.js"),
    join(process.cwd(), "dist", "client", "kanban-v2-browser.js"),
    join(
      process.cwd(),
      "packages",
      "cli",
      "dist",
      "client",
      "kanban-v2-browser.js",
    ),
  ].find((path) => existsSync(path));
  return found ?? null;
}

export function readKanbanV2DevBundle(): { path: string; bytes: string } | null {
  const path = resolveKanbanV2DevBundlePath();
  if (!path) return null;
  try {
    return { path, bytes: readFileSync(path, "utf8") };
  } catch {
    return null;
  }
}

function statMtime(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

function v2BundleSourcePaths(): string[] {
  const gen = [
    join(__dirname, "kanban-v2-bundle.gen.js"),
    join(__dirname, "kanban-v2-bundle.gen.ts"),
  ].filter((p) => existsSync(p));
  return gen.length > 0 ? gen : [fileURLToPath(import.meta.url)];
}

const INLINED_V2_BUNDLE_MTIMES: BundleFileMtime[] = v2BundleSourcePaths().map(
  (path) => ({ path, mtimeMs: statMtime(path) }),
);

// base64-encoded SVG favicon, not a credential (same glyph as the v1 board).
const FAVICON_DATA_URI =
  "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxOCAxOCIgZmlsbD0ibm9uZSI+PHJlY3Qgd2lkdGg9IjE4IiBoZWlnaHQ9IjE4IiByeD0iNCIgZmlsbD0iIzI1NjNlYiIvPjxyZWN0IHg9IjIuNSIgeT0iNSIgd2lkdGg9IjIiIGhlaWdodD0iOCIgcng9IjEiIGZpbGw9IndoaXRlIiBvcGFjaXR5PSIwLjciLz48cmVjdCB4PSI2LjUiIHk9IjIiIHdpZHRoPSIyIiBoZWlnaHQ9IjE0IiByeD0iMSIgZmlsbD0id2hpdGUiLz48cmVjdCB4PSIxMC41IiB5PSI2IiB3aWR0aD0iMiIgaGVpZ2h0PSI2IiByeD0iMSIgZmlsbD0id2hpdGUiIG9wYWNpdHk9IjAuNyIvPjxyZWN0IHg9IjE0LjUiIHk9IjQiIHdpZHRoPSIyIiBoZWlnaHQ9IjEwIiByeD0iMSIgZmlsbD0id2hpdGUiIG9wYWNpdHk9IjAuODUiLz48L3N2Zz4=";

const SHELL_CSS =
  "html,body{margin:0;padding:0;height:100%;overflow:hidden}" +
  "body{background:#eef0f4}" +
  ":root[data-theme=\"dark\"] body{background:#090c11}" +
  "#root{height:100%;width:100%}" +
  ".v2-host-root{display:flex;height:100dvh;width:100vw;overflow:hidden}" +
  ".v2-host-app{flex:1 1 auto;min-width:0}" +
  "@media (max-width:767px){" +
  ".v2-hdr-btn .v2-hdr-label{display:none}" +
  ".v2-hdr-btn{padding:0 7px !important}" +
  ".v2-topbar{gap:4px;padding:0 8px}" +
  ".v2-board-id{flex:1 1 auto;min-width:0}" +
  ".v2-topbar .v2-spacer{flex:0 0 0}" +
  ".v2-topbar .v2-icon-btn{width:30px;height:30px}" +
  ".v2-topbar .v2-btn-sm{height:30px;padding:0 7px}" +
  ".v2-topbar .v2-new-task{height:32px;padding:0 8px}" +
  "}";

function globalsScript(opts: KanbanOptions): string {
  return (
    `window.__PORT__ = ${opts.port}; ` +
    `window.__CLI_VERSION__ = ${JSON.stringify(opts.cliVersion ?? "")}; ` +
    `window.__VIBEFLOW_USER__ = ${JSON.stringify(getCurrentUserId())};`
  );
}

function productionShell(opts: KanbanOptions): string {
  if (KANBAN_V2_BUNDLE) warnIfBundleStale({ inlined: INLINED_V2_BUNDLE_MTIMES });
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
  <title>Vibeflow — Board</title>
  <link rel="icon" href="${FAVICON_DATA_URI}" type="image/svg+xml">
  <style>${KANBAN_CSS}</style>
  <style>${KANBAN_V2_CSS}</style>
  <style>${SHELL_CSS}</style>
</head>
<body class="v2-host-body">
  <div id="root"></div>
  <script>${globalsScript(opts)}</script>
  <script>${KANBAN_V2_BUNDLE || "console.error('[vibeflow] v2 kanban bundle missing — rebuild the CLI');"}</script>
</body>
</html>`;
}

function devShell(opts: KanbanOptions): string {
  const missing = readKanbanV2DevBundle() === null;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
  <title>Vibeflow — Board (v2 dev)</title>
  <link rel="icon" href="${FAVICON_DATA_URI}" type="image/svg+xml">
  <style>${KANBAN_CSS}</style>
  <style>${KANBAN_V2_CSS}</style>
  <style>${SHELL_CSS}</style>
</head>
<body class="v2-host-body">
  <div id="root"></div>
  ${missing ? `<!-- ${KANBAN_V2_DEV_BUNDLE_MISSING} -->` : ""}
  <script>${globalsScript(opts)} window.__VIBEFLOW_DEV__ = true;</script>
  <script src="${KANBAN_V2_DEV_BUNDLE_ROUTE}"></script>
  <script>(function(){try{var p=window.location.protocol==="https:"?"wss:":"ws:";var ws=new WebSocket(p+"//"+window.location.host);ws.addEventListener("message",function(ev){try{var msg=JSON.parse(ev.data);if(msg&&msg.type===${JSON.stringify(KANBAN_RELOAD_MESSAGE_TYPE)}){window.location.reload();}}catch(e){/* keep the live-reload socket alive */}});}catch(e){console.error("[vibeflow] kanban v2 dev live-reload socket failed",e);}})();</script>
</body>
</html>`;
}

/** Returns the /v2/kanban dashboard HTML (production inline or dev asset shell). */
export function getKanbanV2Html(port: number): string;
export function getKanbanV2Html(opts: KanbanOptions): string;
export function getKanbanV2Html(portOrOpts: number | KanbanOptions): string {
  const opts: KanbanOptions =
    typeof portOrOpts === "number" ? { port: portOrOpts } : portOrOpts;
  if (isKanbanDevMode(opts.dev)) {
    if (readKanbanV2DevBundle() === null) {
      console.error(KANBAN_V2_DEV_BUNDLE_MISSING);
    }
    return devShell(opts);
  }
  return productionShell(opts);
}
