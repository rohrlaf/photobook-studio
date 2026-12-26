import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  Button,
  Dialog,
  Modal as RacModal,
  ModalOverlay,
} from 'react-aria-components';

/**
 * In-app modal dialogs. window.prompt/confirm/alert are NOT implemented in
 * WKWebView (they silently return null/false), so all user input and
 * confirmation flows must use these components instead.
 *
 * Built on React Aria Components ModalOverlay/Modal/Dialog: the focus trap,
 * Escape-to-close and backdrop dismissal come from RAC (previously hand-rolled
 * with a window keydown listener and a backdrop mousedown check). The wrapper
 * API (title/onClose/children/footer/wide) is unchanged so call sites don't
 * change, and the visuals are identical to the previous overlay. The Dialog
 * uses display:contents so the panel's flex layout matches the old structure
 * exactly (header / scrollable content / footer directly inside the panel).
 */

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <ModalOverlay
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      isDismissable
      className="fixed inset-0 z-[400] flex items-center justify-center bg-black/60"
    >
      <RacModal
        className={`bg-bg-secondary border border-border-light rounded-xl shadow-2xl flex flex-col max-h-[85vh] ${
          wide ? 'w-[560px]' : 'w-[420px]'
        }`}
      >
        <Dialog aria-label={title} className="contents outline-none">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-border">
            <h2 className="text-sm font-semibold text-text-primary">{title}</h2>
            <Button
              onPress={onClose}
              className="p-1 rounded text-text-muted hover:text-text-primary hover:bg-bg-elevated cursor-pointer"
              aria-label="Close"
            >
              <X size={16} />
            </Button>
          </div>
          <div className="px-5 py-4 overflow-auto text-sm text-text-secondary">{children}</div>
          {footer && (
            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-border">
              {footer}
            </div>
          )}
        </Dialog>
      </RacModal>
    </ModalOverlay>
  );
}

export function DialogButton({
  onClick,
  children,
  primary,
  danger,
  disabled,
}: {
  onClick: () => void;
  children: React.ReactNode;
  primary?: boolean;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <Button
      onPress={onClick}
      isDisabled={disabled}
      aria-disabled={disabled}
      className={`px-4 h-9 rounded-md text-sm font-medium cursor-pointer transition-colors data-[disabled]:opacity-40 data-[disabled]:cursor-not-allowed ${
        danger
          ? 'bg-error text-white hover:opacity-90'
          : primary
            ? 'bg-accent text-white hover:bg-accent-hover'
            : 'bg-bg-elevated border border-border-light text-text-primary hover:bg-border-light'
      }`}
    >
      {children}
    </Button>
  );
}

/** Text-input dialog (replaces window.prompt). Enter submits, Escape cancels. */
export function PromptDialog({
  title,
  label,
  defaultValue = '',
  placeholder,
  confirmLabel = 'OK',
  getWarning,
  onSubmit,
  onCancel,
}: {
  title: string;
  label?: string;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  /** Live warning computed from the current input, e.g. duplicate names. */
  getWarning?: (value: string) => string | null;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(defaultValue);
  const inputRef = useRef<HTMLInputElement>(null);
  const warning = getWarning?.(value) ?? null;

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const submit = () => {
    if (!value.trim()) return;
    onSubmit(value.trim());
  };

  return (
    <Modal
      title={title}
      onClose={onCancel}
      footer={
        <>
          <DialogButton onClick={onCancel}>Cancel</DialogButton>
          <DialogButton primary onClick={submit} disabled={!value.trim()}>
            {confirmLabel}
          </DialogButton>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {label && <div className="text-xs text-text-muted mb-1.5">{label}</div>}
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          className="w-full bg-bg-tertiary border border-border rounded-md px-3 py-2 text-sm text-text-primary focus:border-accent focus:outline-none"
        />
        {warning && <div className="mt-2 text-xs text-warning">{warning}</div>}
      </form>
    </Modal>
  );
}

/** Confirmation dialog (replaces window.confirm). */
export function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirm',
  danger,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      footer={
        <>
          <DialogButton onClick={onCancel}>Cancel</DialogButton>
          <DialogButton primary={!danger} danger={danger} onClick={onConfirm}>
            {confirmLabel}
          </DialogButton>
        </>
      }
    >
      <p className="text-sm text-text-secondary leading-relaxed">{message}</p>
    </Modal>
  );
}
