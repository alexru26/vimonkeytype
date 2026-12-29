import type { KeyboardEvent } from "react";

const STEPS: Readonly<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

/** A few choices side by side, one of which is on. */
export function Toggle<T extends string>({
  name,
  label,
  values,
  current,
  focusable,
  onChange,
}: {
  name: string;
  label: string;
  values: readonly T[];
  /** Null while it is not known. */
  current: T | null;
  /** Off where the keyboard focus has to stay on the editor. */
  focusable: boolean;
  onChange: (value: T) => void;
}) {
  const tabStop = current ?? values[0];
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = STEPS[event.key];
    if (!step || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const at = values.findIndex((value) => value === tabStop) + step;
    const next = values.at(at % values.length);
    if (next === undefined) return;
    onChange(next);
    event.currentTarget
      .querySelector<HTMLElement>(`[data-value="${next}"]`)
      ?.focus();
  };
  return (
    <div
      className={`toggle ${name}-toggle`}
      role="radiogroup"
      aria-label={label}
      data-testid={`${name}-toggle`}
      onKeyDown={focusable ? onKeyDown : undefined}
    >
      {values.map((value) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={current === value}
          data-value={value}
          tabIndex={focusable && value === tabStop ? 0 : -1}
          onMouseDown={(event) => !focusable && event.preventDefault()}
          onClick={() => onChange(value)}
        >
          {value}
        </button>
      ))}
    </div>
  );
}
