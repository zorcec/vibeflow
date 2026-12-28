import React from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Dialog as BaseDialog } from "@base-ui-components/react/dialog";
import { cn } from "../../primitives";
import { IconButton } from "./icon-button";
import { useV2PortalContainer } from "./portal";

export interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** `bottom` is the mobile detail sheet; `right` is the tablet side sheet. */
  side?: "bottom" | "right";
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  container?: HTMLElement | null;
  id?: string;
  closeLabel?: string;
}

/** Sheet — edge-anchored modal surface with a grab handle and scroll body. */
export function Sheet({
  open,
  onOpenChange,
  title,
  side = "bottom",
  children,
  footer,
  className,
  container,
  id,
  closeLabel = "Close sheet",
}: SheetProps) {
  const { anchorRef, resolved } = useV2PortalContainer(container);
  return (
    <>
      <span ref={anchorRef} hidden aria-hidden="true" />
      <BaseDialog.Root open={open} onOpenChange={onOpenChange} modal>
        <BaseDialog.Portal container={resolved ?? undefined}>
          <BaseDialog.Backdrop
            data-role="v2-sheet-backdrop"
            className="v2-dialog-backdrop"
          />
          <BaseDialog.Popup
            aria-modal="true"
            id={id}
            data-role="v2-sheet"
            className={cn("v2-sheet", `v2-sheet-${side}`, className)}
          >
            <div className="v2-sheet-grab" aria-hidden="true">
              <i />
            </div>
            <div className="v2-sheet-head">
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
            <div className="v2-sheet-body" tabIndex={0}>
              {children}
            </div>
            {footer ? <div className="v2-dialog-footer v2-sheet-footer">{footer}</div> : null}
          </BaseDialog.Popup>
        </BaseDialog.Portal>
      </BaseDialog.Root>
    </>
  );
}
