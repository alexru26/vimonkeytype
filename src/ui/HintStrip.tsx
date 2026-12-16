import type { PlanStep } from "@/solver/edit";

/** Names of special keys, shown as on a keyboard. */
const LABELS: Readonly<Record<string, string>> = {
  " ": "space",
  "<Esc>": "esc",
  "<CR>": "enter",
  "<BS>": "bksp",
};

/** How a key is shown on its keycap: `<C-w>` as `ctrl-w`. */
export function keyLabel(key: string): string {
  const named = LABELS[key];
  if (named) return named;
  const ctrl = /^<C-(.)>$/.exec(key);
  return ctrl ? `ctrl-${ctrl[1]?.toLowerCase()}` : key;
}

/** The optimal keys for the current task, one group of keycaps per command. */
export function HintStrip({ steps }: { steps: readonly PlanStep[] | null }) {
  return (
    <div className="hint-strip" data-testid="hint" aria-label="hint">
      {steps?.map((step, i) => (
        <span key={i} className="hint-step" data-testid="hint-step">
          {step.keys.map((key, k) => (
            <kbd key={k} data-key={key}>
              {keyLabel(key)}
            </kbd>
          ))}
        </span>
      ))}
    </div>
  );
}
