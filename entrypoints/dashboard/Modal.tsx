import { useEffect, useRef, type ReactNode } from 'react';

/** A native modal dialog: the page behind it cannot be reached by keyboard or screen reader. */
export function Modal({ role = 'dialog', labelledBy, onClose, children }: {
  role?: 'dialog' | 'alertdialog';
  labelledBy: string;
  /** Leave out when the dialog must be answered. */
  onClose?: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
  }, []);
  return (
    <dialog
      ref={ref}
      className="dialog"
      role={role}
      aria-labelledby={labelledBy}
      onCancel={(e) => e.preventDefault()}
      // Handled here so Escape cannot force a required dialog shut.
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        onClose?.();
      }}
    >
      {children}
    </dialog>
  );
}
