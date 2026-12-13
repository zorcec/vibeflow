/**
 * How long the browser suite waits for a CONDITION before calling it absent.
 *
 * WHY (ticket o870o58w): the gate runs several lanes drawn on one box, and a
 * loaded box slows Playwright's own round trips, React's render and the board's
 * store reads. Specs that awaited a condition with a 5–8 s budget failed in
 * lanes that changed neither the spec nor the product, and each attempt failed
 * a DIFFERENT spec — the signature of a budget being measured on a contended
 * scheduler rather than of a broken behaviour.
 *
 * A budget is not an assertion. Every wait that uses this constant still pins
 * the CONTENT it waits for (the row attached, the title changed, the rule
 * drawn); what changes is only how long an absence is believed. A real
 * regression still fails — it just fails by saying what it could not find.
 *
 * Do NOT use this for waits whose DURATION is the point (an animation that must
 * finish in N ms, a spinner that must not appear, a debounce window). Those
 * keep their own tight budget on purpose.
 */
export const CONTENT_WAIT_MS = 20_000;
