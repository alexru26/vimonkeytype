import { parseKeys } from "@/vim";
import { keyLabel } from "./HintStrip";

/** Keys in vim notation as keycaps. */
export function KeyList({ keys }: { keys: string }) {
  return (
    <span className="key-list">
      {parseKeys(keys).map((key, i) => (
        <kbd key={i}>{keyLabel(key)}</kbd>
      ))}
    </span>
  );
}
