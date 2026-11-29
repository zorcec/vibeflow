import React from "react";

/**
 * `[headersRef, headersKey]` — the ref carries the host's latest headers
 * into a long-lived effect closure; the JSON of their CONTENT keys the
 * effect, so an inline object literal in the host never restarts the poll.
 */
export function useHeadersRef(
  headers: Record<string, string> | undefined,
): [React.RefObject<Record<string, string> | undefined>, string] {
  const headersRef = React.useRef(headers);
  headersRef.current = headers;
  return [headersRef, JSON.stringify(headers ?? {})];
}

/** One feed GET: uncached and abortable, with the headers the host passed. */
export function feedGet(
  url: string,
  headers: Record<string, string> | undefined,
  signal: AbortSignal,
): Promise<Response> {
  return fetch(url, { headers, cache: "no-store", signal });
}
