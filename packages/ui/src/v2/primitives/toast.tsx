import React, { useEffect } from "react";
import type { ReactNode } from "react";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastProps {
  message: ReactNode;
  /** Visibility; kept mounted so the slide transition can play. */
  open: boolean;
  action?: ToastAction;
  /** Auto-dismiss delay. */
  duration?: number;
  onDismiss?: () => void;
}

/**
 * Toast — bottom-centre status message with optional Undo.
 *
 * DECISION (2026-12-28, v2 kanban prototype parity): 5200ms auto-dismiss.
 * The approved C′ prototype keeps move/undo toasts for 5.2s — long enough to
 * read and undo without lingering; keep the value here so every host agrees.
 */
const TOAST_DURATION_MS = 5200;

export function Toast({
  message,
  open,
  action,
  duration = TOAST_DURATION_MS,
  onDismiss,
}: ToastProps) {
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      onDismiss?.();
    }, duration);
    return () => clearTimeout(timer);
  }, [open, message, duration, onDismiss]);

  return (
    <div
      className={open ? "v2-toast is-on" : "v2-toast"}
      role="status"
      aria-live="polite"
      data-role="v2-toast"
    >
      <span>{message}</span>
      {action ? (
        <button
          type="button"
          className="v2-toast-action"
          onClick={() => {
            action.onClick();
            onDismiss?.();
          }}
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}
