import { createRoot } from "react-dom/client";
import { configureWasmBaseUrl } from "@vibeflow-tools/ui/kanban";
import { App } from "./App.js";
import { installKanbanErrorReporting } from "../kanban/error-report.js";
import { KanbanErrorBoundary } from "../kanban/error-boundary.js";

installKanbanErrorReporting();

// Image-ingest wasm shares the same-origin route the v1 board uses.
try {
  configureWasmBaseUrl(`${window.location.origin}/__vibeflow__/codecs`);
} catch {
  /* unconfigured — graceful fallback in the transform */
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <KanbanErrorBoundary>
      <App />
    </KanbanErrorBoundary>,
  );
}
