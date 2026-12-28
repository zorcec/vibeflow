import { useLayoutEffect, useRef, useState } from "react";

/**
 * Portal target for v2 overlays.
 *
 * v2 tokens live on `.vf2`, not `:root`, so a portal appended to
 * `document.body` would render unstyled. This finds the nearest `.vf2`
 * ancestor of the mount point and returns it as the portal container.
 */
export function useV2PortalContainer(container?: HTMLElement | null): {
  anchorRef: React.RefObject<HTMLSpanElement | null>;
  resolved: HTMLElement | null;
} {
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const [detected, setDetected] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (container) return;
    const root = anchorRef.current?.closest(".vf2") as HTMLElement | null;
    if (root) setDetected(root);
  }, [container]);

  return { anchorRef, resolved: container ?? detected };
}
