import type { MoveStep } from "@/solver/movement";

function keyLabel(key: string): string {
  return key === " " ? "space" : key;
}

/** The optimal keys for the current task, one group of keycaps per command. */
export function HintStrip({ steps }: { steps: readonly MoveStep[] | null }) {
  return (
    <div className="hint-strip" data-testid="hint" aria-label="hint">
      {steps?.map((step, i) => (
        <span key={i} className="hint-step" data-testid="hint-step">
          {step.keys.map((key, k) => (
            <kbd key={k}>{keyLabel(key)}</kbd>
          ))}
        </span>
      ))}
    </div>
  );
}
