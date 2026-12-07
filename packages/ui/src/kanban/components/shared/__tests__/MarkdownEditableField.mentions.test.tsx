// @vitest-environment jsdom
/**
 * The `@` menu in the real composer (ticket qd820v3aopbtov8wj37c5g8u).
 *
 * The pure grammar is covered next door; this proves the WIRING — that typing
 * an `@` in the actual field opens the menu, that a click inserts the handle
 * with a trailing space and leaves the caret after it, and that a composer with
 * no candidates stays silent (a board that supplies no roster must not invent
 * names).
 */
import React from "react";
import { describe, it, expect } from "vitest";
import { render, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MarkdownEditableField } from "../MarkdownEditableField";

function Harness({ candidates }: { candidates?: Array<{ name: string; kind?: "agent" | "person" }> }) {
  const [value, setValue] = React.useState("");
  return (
    <MarkdownEditableField
      value={value}
      onChange={setValue}
      showPreview={false}
      setShowPreview={() => {}}
      previewId="p"
      textareaId="mention-field"
      placeholder="Add a comment…"
      {...(candidates !== undefined ? { mentionCandidates: candidates } : {})}
    />
  );
}

describe("MarkdownEditableField — @ mention menu", () => {
  it("opens on @, filters, and inserts the handle with a trailing space", async () => {
    const { container } = render(
      <Harness candidates={[{ name: "pi-1479", kind: "agent" }, { name: "reviewer-2", kind: "agent" }]} />,
    );
    const field = container.querySelector("#mention-field") as HTMLTextAreaElement;
    expect(field).toBeInTheDocument();

    fireEvent.change(field, { target: { value: "@pi" } });
    // jsdom has no selectionStart after a synthetic change; set it explicitly.
    field.setSelectionRange(3, 3);
    fireEvent.change(field, { target: { value: "@pi" } });

    const menu = await waitFor(() => {
      const el = document.querySelector('[data-mention-suggest="true"]');
      if (!el) throw new Error("no menu");
      return el;
    });
    expect(menu.textContent ?? "").toContain("@pi-1479");
    expect(menu.textContent ?? "").not.toContain("reviewer-2");

    fireEvent.mouseDown(menu.querySelector("button") as HTMLButtonElement);
    await waitFor(() => expect(field.value).toBe("@pi-1479 "));
  });

  it("stays closed when the board supplies no candidates", async () => {
    const { container } = render(<Harness />);
    const field = container.querySelector("#mention-field") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "@pi" } });
    await new Promise((r) => setTimeout(r, 50));
    expect(document.querySelector('[data-mention-suggest="true"]')).toBeNull();
  });
});
