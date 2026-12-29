/**
 * Browser-side kanban design switch telemetry (local CLI board).
 *
 * The browser cannot use posthog-node and must not read telemetry config, so
 * it POSTs only the two fixed design names to `/api/client-kanban-switch` and
 * the server enforces `isTelemetryEnabled()` (the same flag and test-env guard
 * as `cli_error`). Anything else in the request body is ignored, no task IDs,
 * titles, paths or query strings are accepted, and the endpoint always answers
 * 204 so a disabled/dropped event is indistinguishable from success.
 */
import type express from "express";
import { capture, isTelemetryEnabled } from "../telemetry.js";

export const KANBAN_DESIGN_SWITCH_EVENT = "kanban_design_switch";

export type KanbanDesign = "legacy" | "v2";
export type KanbanSwitchSurface = "local" | "hosted";

function isKanbanDesign(value: unknown): value is KanbanDesign {
  return value === "legacy" || value === "v2";
}

/** Report one directional switch through the existing CLI telemetry sink. */
export function reportKanbanDesignSwitch(
  from: unknown,
  to: unknown,
): boolean {
  if (!isKanbanDesign(from) || !isKanbanDesign(to) || from === to) return false;
  if (!isTelemetryEnabled()) return false;
  capture(KANBAN_DESIGN_SWITCH_EVENT, {
    from,
    to,
    surface: "local",
  });
  return true;
}

/** `POST /api/client-kanban-switch` — always 204, accept-and-drop when off. */
export function registerClientKanbanSwitchRoute(
  app: express.Application,
): void {
  app.post("/api/client-kanban-switch", (req, res) => {
    if (isTelemetryEnabled()) {
      const body = (req.body ?? {}) as Record<string, unknown>;
      reportKanbanDesignSwitch(body.from, body.to);
    }
    res.status(204).end();
  });
}
