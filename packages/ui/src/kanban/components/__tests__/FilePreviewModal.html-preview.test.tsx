// @vitest-environment jsdom
/**
 * HTML preview in the modal (ticket ra4b0ckvwcbzza3m8qvwrhkk).
 *
 * The HTML preview used to open in a NEW TAB as a `blob:` URL — saving that
 * tab named the file after the blob's v4 id (`8257bad7-…`) instead of the
 * real name. It now renders inside the modal in a fully sandboxed iframe
 * (no `allow-scripts`, no `allow-same-origin`: stored HTML renders, never
 * executes against the app origin), and the modal's Download link — which
 * carries `download={name}` — is the only download.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { FilePreviewModal } from "../FilePreviewModal";

const NAME = "proposal-agent-visibility.html";
const BODY = "<!doctype html><html><body>agent visibility proposal</body></html>";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubFetchAndBlob() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => "text/html" },
      arrayBuffer: async () => new TextEncoder().encode(BODY).buffer,
      text: async () => BODY,
      json: async () => ({}),
    })),
  );
  // jsdom has no object URLs.
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => "blob:http://localhost/8257bad7-78ad-483e-9720-ec706849d407"),
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: vi.fn(),
  });
}

describe("FilePreviewModal — HTML renders sandboxed, downloads by name", () => {
  it("renders the HTML in an iframe whose sandbox grants nothing", async () => {
    stubFetchAndBlob();
    render(
      <FilePreviewModal open name={NAME} url="/api/tasks/t1/files/p.html" onClose={vi.fn()} />,
    );

    const frame = (await screen.findByTitle(NAME)) as HTMLIFrameElement;
    expect(frame.tagName).toBe("IFRAME");
    // `sandbox=""` = every restriction: no allow-scripts, no allow-same-origin.
    const sandbox = frame.getAttribute("sandbox");
    expect(sandbox).not.toBeNull();
    expect(sandbox).toBe("");
    expect(sandbox).not.toContain("allow-scripts");
    expect(sandbox).not.toContain("allow-same-origin");
    // The bytes come from the object URL, never a navigation of the app.
    expect(frame.getAttribute("src")).toBe(
      "blob:http://localhost/8257bad7-78ad-483e-9720-ec706849d407",
    );
    // …and the "no preview for this file type" fallback is gone for HTML.
    expect(screen.queryByText("Preview not available for this file type.")).toBeNull();
  });

  it("keeps the named Download link as the only download", async () => {
    stubFetchAndBlob();
    render(
      <FilePreviewModal open name={NAME} url="/api/tasks/t1/files/p.html" onClose={vi.fn()} />,
    );
    await screen.findByTitle(NAME);

    const links = screen.getAllByTitle("Download") as HTMLAnchorElement[];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link.getAttribute("download")).toBe(NAME);
    }
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
  });
});
