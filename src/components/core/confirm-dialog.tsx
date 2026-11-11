"use client";

import * as React from "react";

import {
  AlertDialog as BaseAlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "~/components/ui/alert-dialog";
import { Spinner } from "~/components/ui/spinner";

interface AlertDialogProps {
  /** The element that opens the dialog when clicked */
  trigger: React.ReactNode;
  /** Dialog title */
  title: string;
  /** Dialog description explaining the action */
  description: string;
  /** Confirm button label (defaults to "Confirm") */
  confirmLabel?: string;
  /** Cancel button label (defaults to "Cancel") */
  cancelLabel?: string;
  /** Confirm button variant (defaults to "destructive") */
  confirmVariant?:
    | "default"
    | "destructive"
    | "outline"
    | "secondary"
    | "ghost"
    | "link";
  /** Called when the user clicks confirm */
  onConfirm: () => void | Promise<void>;
  /** Whether the confirm action is in progress */
  isPending?: boolean;
  /** Whether the dialog is disabled (prevents opening) */
  disabled?: boolean;
  /** Extra content between the description and the buttons (choices, lists) */
  children?: React.ReactNode;
  /** Whether the confirm button is disabled (e.g. a required choice is missing) */
  confirmDisabled?: boolean;
  /** Called when the dialog opens or closes */
  onOpenChange?: (open: boolean) => void;
}

export function AlertDialog({
  trigger,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  confirmVariant = "destructive",
  onConfirm,
  isPending = false,
  disabled = false,
  children,
  confirmDisabled = false,
  onOpenChange,
}: AlertDialogProps) {
  const [open, setOpenState] = React.useState(false);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };

  const handleConfirm = async (e: React.MouseEvent) => {
    e.preventDefault();
    try {
      await onConfirm();
      setOpen(false);
    } catch {
      return;
    }
  };

  return (
    <BaseAlertDialog open={open} onOpenChange={disabled ? undefined : setOpen}>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>
            {cancelLabel}
          </AlertDialogCancel>
          <AlertDialogAction
            variant={confirmVariant}
            disabled={isPending || confirmDisabled}
            onClick={handleConfirm}
          >
            {isPending ? (
              <>
                <Spinner className="mr-2" />
                {confirmLabel}
              </>
            ) : (
              confirmLabel
            )}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </BaseAlertDialog>
  );
}
