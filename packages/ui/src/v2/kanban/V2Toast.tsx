import React from "react";
import { Toast } from "../primitives";
import type { V2ToastMessage } from "./types";

export interface V2ToastProps {
  toast: V2ToastMessage | null;
  onDismiss: (toastId?: number) => void;
}

export function V2Toast({ toast, onDismiss }: V2ToastProps) {
  return (
    <Toast
      key={toast?.id ?? "idle"}
      open={Boolean(toast)}
      message={toast?.message ?? ""}
      action={toast?.action}
      onDismiss={() => onDismiss(toast?.id)}
    />
  );
}
