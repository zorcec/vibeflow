import React from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Dialog as BaseDialog } from "@base-ui-components/react/dialog";
import { cn } from "../../primitives";
import { IconButton } from "./icon-button";
import { useV2PortalContainer } from "./portal";

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  container?: HTMLElement | null;
  id?: string;
  closeLabel?: string;
}

/**
 * Dialog — modal surface on Base UI (focus trap, restore, Escape, aria-modal).
 * Portalled into the nearest `.vf2` root so v2 tokens resolve.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
  container,
  id,
  closeLabel = "Close dialog",
}: DialogProps) {
  const { anchorRef, resolved } = useV2PortalContainer(container);
  return (
    <>
      <span ref={anchorRef} hidden aria-hidden="true" />
      <BaseDialog.Root open={open} onOpenChange={onOpenChange} modal>
        <BaseDialog.Portal container={resolved ?? undefined}>
          <BaseDialog.Backdrop
            data-role="v2-dialog-backdrop"
            className="v2-dialog-backdrop"
          />
          <BaseDialog.Popup
            aria-modal="true"
            id={id}
            data-role="v2-dialog"
            className={cn("v2-dialog", className)}
          >
            <div className="v2-dialog-head">
              <BaseDialog.Title className="v2-dialog-title">
                {title}
              </BaseDialog.Title>
              <IconButton
                label={closeLabel}
                size="sm"
                onClick={() => onOpenChange(false)}
              >
                <X aria-hidden="true" className="v2-ic" />
              </IconButton>
            </div>
            {description ? (
              <BaseDialog.Description className="v2-dialog-desc">
                {description}
              </BaseDialog.Description>
            ) : null}
            <div className="v2-dialog-body" tabIndex={0}>
              {children}
            </div>
            {footer ? <div className="v2-dialog-footer">{footer}</div> : null}
          </BaseDialog.Popup>
        </BaseDialog.Portal>
      </BaseDialog.Root>
    </>
  );
}
