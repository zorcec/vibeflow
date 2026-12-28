/** Shared v2 visual tones. Every tone has one CSS class pair in tokens.css. */
export type V2Tone = "slate" | "accent" | "warn" | "violet" | "ok" | "danger";

export type V2UserTone = "blue" | "green" | "amber" | "violet" | "pink";

/** Apply the status-tone custom properties (`--v2-st`, `--v2-st-soft`). */
export const V2_TONE_CLASS: Record<V2Tone, string> = {
  slate: "v2-st-slate",
  accent: "v2-st-accent",
  warn: "v2-st-warn",
  violet: "v2-st-violet",
  ok: "v2-st-ok",
  danger: "v2-st-danger",
};

export type V2PriorityLevel = "P0" | "P1" | "P2" | "P3";

export const V2_PRIORITY_TONE_CLASS: Record<V2PriorityLevel, string> = {
  P0: "v2-prio-p0",
  P1: "v2-prio-p1",
  P2: "v2-prio-p2",
  P3: "v2-prio-p3",
};
