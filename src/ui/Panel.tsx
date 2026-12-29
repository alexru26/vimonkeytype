"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * A panel dropped down below the test bar. Escape, a click outside or the
 * button that opened it closes it. While open it has keyboard focus, so keys
 * work the panel rather than vim, and Tab stays within it.
 */
export function Panel({
  view,
  label,
  onClose,
  children,
}: {
  /**
   * What the panel shows, or null when closed. When it changes, focus moves
   * to the panel, or to the field in it marked `data-autofocus`.
   */
  view: string | null;
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const open = view !== null;

  useEffect(() => {
    if (view === null) return;
    const field = ref.current?.querySelector<HTMLElement>("[data-autofocus]");
    (field ?? ref.current)?.focus({ preventScroll: true });
  }, [view]);

  useLayoutEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    if (!active || active === document.body || active.matches(":disabled"))
      ref.current?.focus({ preventScroll: true });
  });

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      event.stopPropagation();
      if (event.key === "Tab") {
        event.preventDefault();
        const items = [
          ...(ref.current?.querySelectorAll<HTMLElement>(
            ":is(button, input, select, textarea):not(:disabled)",
          ) ?? []),
        ];
        const at = items.indexOf(document.activeElement as HTMLElement);
        const step = event.shiftKey ? -1 : 1;
        const next =
          at === -1
            ? event.shiftKey
              ? items.length - 1
              : 0
            : (at + step + items.length) % items.length;
        items[next]?.focus();
        return;
      }
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (event: MouseEvent): void => {
      const target = event.target as Node;
      if (ref.current?.contains(target)) return;
      // The buttons that open panels switch or close them themselves.
      if (
        target instanceof Element &&
        target.closest('[aria-haspopup="dialog"]')
      ) {
        return;
      }
      // Focus goes back to the editor, not to whatever was clicked.
      if (!(target instanceof HTMLInputElement)) event.preventDefault();
      onClose();
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [open, onClose]);

  return (
    <div
      ref={ref}
      className="panel"
      role="dialog"
      aria-label={label}
      data-open={open}
      inert={!open}
      tabIndex={-1}
    >
      {children}
    </div>
  );
}

/** A panel's title, with links to choose everything in it or nothing. */
export function PanelHeader({
  title,
  onAll,
  onNone,
}: {
  title: string;
  onAll: () => void;
  onNone: () => void;
}) {
  return (
    <header className="picker-header">
      <h2>{title}</h2>
      <span className="picker-links">
        <button type="button" className="picker-link" onClick={onAll}>
          all
        </button>
        <button type="button" className="picker-link" onClick={onNone}>
          none
        </button>
      </span>
    </header>
  );
}

/** A checkbox with its name beside it, and more about it below the name. */
export function PanelCheck({
  name,
  checked,
  disabled = false,
  onChange,
  children,
}: {
  name: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <label className="picker-group">
      <input
        type="checkbox"
        className="picker-input"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="picker-check" aria-hidden="true" />
      <span className="picker-name">{name}</span>
      {children}
    </label>
  );
}
