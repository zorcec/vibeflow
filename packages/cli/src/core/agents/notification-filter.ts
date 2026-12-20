/**
 * The LOCAL twin of the hosted `notificationFilter` PATCH field (ticket
 * d7hb4f5iqbrpn82ym5awls07).
 *
 * WHY THIS EXISTS: the shared Team panel writes ONE wire field on both boards,
 * and only the hosted route had it. The local PATCH used to accept `settings`
 * alone — but a `settings` write is a FULL REPLACEMENT on both surfaces
 * (`settingsWithModel` spreads the blob it is given), so
 * `settings: { notify: { filter } }` would have erased `settings.model`. The
 * field is therefore learned here, and it deep-merges: the write lands in the
 * row's EXISTING settings and touches only `notify.filter`.
 *
 * The module mirrors `packages/web/src/server/agents/notification-filter.ts`
 * deliberately — same field name, same storage path, same refusals — because
 * the two surfaces answer one contract (ADR-0008 item 6). It does NOT import
 * the web copy: the two packages do not depend on each other, and the shared
 * vocabulary (`NOTIFICATION_FILTER_DIMENSIONS`) is what keeps them honest.
 *
 * VALIDATION IS A WRITE GATE, exactly as hosted: a stored filter is read on
 * every feed poll, so an unknown dimension or a blank value is REFUSED by name
 * rather than silently widening the feed forever. Absent stays `null` — this
 * module never fills in a default (P3-2).
 */
import type { AgentNotificationFilter } from "@vibeflow-tools/shared";
import {
  NOTIFICATION_FILTER_DIMENSIONS,
  NOTIFICATION_FILTER_MAX_LENGTH,
  isBareExclusionMarker,
  isValidNotificationFilterValue,
  splitExclusionMarker,
  type NotificationFilterDimension,
} from "../notifications.js";

/** The top-level write field. `settings.notify.filter` is the storage path. */
export const NOTIFICATION_FILTER_FIELD = "notificationFilter";

/** The one stored path, named so a caller cannot invent a second spelling. */
export const NOTIFICATION_FILTER_SETTINGS_PATH = "settings.notify.filter";

/** The refusal code, shared with the hosted route so one client handles both. */
export const NOTIFICATION_FILTER_ERROR_CODE = "INVALID_FILTER";

/** A refused filter write: named code + actionable sentence, never a stack. */
export class NotificationFilterError extends Error {
  readonly code = NOTIFICATION_FILTER_ERROR_CODE;
  constructor(message: string) {
    super(message);
    this.name = "NotificationFilterError";
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const DIMENSION_LIST = NOTIFICATION_FILTER_DIMENSIONS.join(", ");

/**
 * Validate a filter CLAIMING to be stored (`notificationFilter` on a PATCH
 * body). `null` clears; anything else must be a dimension → token-or-list map.
 *
 * The element rules are the hosted ones, element by element: a stored value is
 * opaque (a control character or a NUL cannot be stored at all), a blank means
 * "impose nothing" and so must be OMITTED rather than stored, and `!` on its
 * own is a marker with no token. Values are never echoed back in a refusal —
 * the offending element is named by index and length instead, because it may
 * hold the very characters that failed.
 */
export function parseNotificationFilter(
  where: string,
  raw: unknown,
): AgentNotificationFilter | null {
  if (raw === null) return null;
  if (!isPlainObject(raw)) {
    throw new NotificationFilterError(
      `${where} must be an object of dimension → token(s), or null to clear the stored filter — got ${
        raw === undefined ? "undefined" : Array.isArray(raw) ? "array" : typeof raw
      }.`,
    );
  }
  const filter: AgentNotificationFilter = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!(NOTIFICATION_FILTER_DIMENSIONS as readonly string[]).includes(key)) {
      throw new NotificationFilterError(
        `${where} names an unknown dimension "${key}". A stored filter is refused rather than ignored, because an unknown key would silently widen the feed — the accepted dimensions are ${DIMENSION_LIST}.`,
      );
    }
    if (typeof value === "string" || Array.isArray(value)) {
      const elements: unknown[] = typeof value === "string" ? [value] : value;
      if (elements.length === 0) {
        throw new NotificationFilterError(
          `${where}.${key} must name at least one value. Omit the dimension to impose nothing, or send null to clear the filter.`,
        );
      }
      const values: string[] = [];
      for (const [index, element] of elements.entries()) {
        if (typeof element !== "string") {
          throw new NotificationFilterError(
            `${where}.${key} element ${index + 1} must be a string, got ${
              Array.isArray(element) ? "array" : typeof element
            }. One dimension is a token or a list of tokens, optionally prefixed with "!" to exclude it.`,
          );
        }
        const trimmed = element.trim();
        if (trimmed === "") {
          throw new NotificationFilterError(
            `${where}.${key} element ${index + 1} is blank. Blank is refused in a STORED filter (unlike a query param, where a blank widens): omit the dimension to impose nothing.`,
          );
        }
        const { token } = splitExclusionMarker(trimmed);
        if (isBareExclusionMarker(trimmed) || !isValidNotificationFilterValue(token)) {
          throw new NotificationFilterError(
            `${where}.${key} element ${index + 1} (${
              element.length
            } characters) must be one token of at most ${NOTIFICATION_FILTER_MAX_LENGTH} characters with no control characters — e.g. ${key}=${
              key === "status" ? "in-progress" : key === "type" ? "task.comment" : "abc123"
            }. Prefix it with "!" to exclude it.`,
          );
        }
        values.push(trimmed);
      }
      filter[key] = typeof value === "string" ? (values[0] as string) : values;
      continue;
    }
    throw new NotificationFilterError(
      `${where}.${key} must be a string or an array of strings, got ${
        value === null ? "null" : typeof value
      }. — e.g. {"${key}":"abc123"} or {"${key}":["abc123","def456"]}.`,
    );
  }
  return filter;
}

/**
 * Write (or clear) the filter inside a settings object, leaving EVERY OTHER KEY
 * alone — this is the deep-merge the panel's acceptance depends on: a model
 * write must not erase the filter and a filter write must not erase the model.
 *
 * `null` REMOVES the key rather than storing a null, so a cleared row answers
 * `null` on the wire instead of accumulating `filter: null` for a future reader
 * to interpret. An empty `notify` is dropped with it, so a row that never used
 * `notify` does not grow an empty object.
 */
export function writeNotificationFilterIntoSettings(
  settings: Record<string, unknown>,
  filter: AgentNotificationFilter | null,
): Record<string, unknown> {
  const existing = settings.notify;
  if (existing !== undefined && !isPlainObject(existing)) {
    throw new NotificationFilterError(
      `${NOTIFICATION_FILTER_SETTINGS_PATH} cannot be written: settings.notify is ${
        Array.isArray(existing) ? "an array" : typeof existing
      }, not an object. Clear it first.`,
    );
  }
  const notify: Record<string, unknown> = { ...(existing ?? {}) };
  if (filter === null) delete notify.filter;
  else notify.filter = filter;
  const next: Record<string, unknown> = { ...settings, notify };
  if (Object.keys(notify).length === 0) delete next.notify;
  return next;
}

/** The dimension a value belongs to, for callers that parse `dim=value` input. */
export type { NotificationFilterDimension };
