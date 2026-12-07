/**
 * Whether `vibeflow agents chat` attaches — on by default, opted out per
 * project (owner decision, 2026-12-07: "Make it opt out, by default is on,
 * but user can opt out").
 *
 * WHY THIS IS A SEPARATE, PURE FUNCTION: the decision has three inputs (the
 * stored preference, the `--stream`/`--no-stream` flag, and the absence of any
 * preference) and the CLI action around it is untestable in a unit lane. Here
 * the rule is one expression with a truth table, so a regression is a red test
 * rather than a behaviour somebody has to remember.
 *
 * The rule, in order:
 *  1. an explicit flag always wins (that is what "opt out" means: a person can
 *     change it for this run even if the file says otherwise);
 *  2. otherwise the stored preference;
 *  3. otherwise ON — the default. A missing value is not a missing feature.
 */
export interface StreamSetting {
  /** From `.vibeflow/config.json`; absent = never asked. */
  stored: boolean | undefined;
  /** `--stream` / `--no-stream` on this invocation; absent = not given. */
  flag: boolean | undefined;
}

export function resolveStreamEnabled({ stored, flag }: StreamSetting): boolean {
  if (flag !== undefined) return flag;
  return stored ?? true;
}

/** What a `--stream`/`--no-stream` run should persist (undefined = leave it). */
export function nextStoredStream(flag: boolean | undefined): boolean | undefined {
  return flag === undefined ? undefined : flag;
}
