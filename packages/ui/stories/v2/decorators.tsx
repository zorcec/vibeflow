import type { Decorator } from "@storybook/react-vite";

/**
 * Shared v2 Storybook frame. The `.vf2` wrapper scopes the v2 token contract
 * and `data-vf2-theme` gives a deterministic light/dark shot through
 * `parameters.v2Theme`. Full-board stories opt out with `v2NoFrame: true`
 * because `V2KanbanApp` owns the `.vf2` root itself.
 */
export const vf2Decorator: Decorator = (Story, context) => {
  if (context.parameters.v2NoFrame) return <Story />;
  const theme = (context.parameters.v2Theme as "light" | "dark" | undefined) ?? "light";
  const fullscreen = context.parameters.layout === "fullscreen";
  return (
    <div
      className="vf2"
      data-vf2-theme={theme}
      style={
        fullscreen
          ? { height: "100dvh", width: "100%", overflow: "hidden", padding: 0 }
          : { padding: 24, minHeight: 140 }
      }
    >
      <Story />
    </div>
  );
};

/** Action logger for story callbacks (no assertions; real interactions). */
export function logV2Action(name: string, payload?: unknown): void {
  console.log(`[v2 story] ${name}`, payload ?? "");
}
