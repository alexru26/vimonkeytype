"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  createState,
  feed,
  type EditorOptions,
  type EditorState,
  type Key,
} from "@/vim";
import { Buffer } from "./Buffer";
import { FullscreenControl } from "./FullscreenControl";
import { toVimKey } from "./keyboard";
import { isApple } from "./platform";

/** Text for free practice until tasks arrive. */
const SAMPLE = [
  "# Greetings, kept small on purpose.",
  "import sys",
  "",
  "",
  "def hello(name: str) -> str:",
  '    """Return a greeting for name. An empty',
  '    name greets the whole world instead."""',
  '    if name == "":',
  '        name = "world"',
  '    return f"hello, {name}!"',
  "",
  "",
  'if __name__ == "__main__":',
  '    print(hello(" ".join(sys.argv[1:])))',
];

/** Indents are four spaces, as most code uses, rather than Neovim's tabs. */
const OPTIONS: EditorOptions = { tabstop: 4, shiftwidth: 4, expandtab: true };

type Action = { type: "key"; key: Key } | { type: "reset" };

function initialState(): EditorState {
  return createState(SAMPLE, { line: 0, col: 0 }, OPTIONS);
}

function reducer(state: EditorState, action: Action): EditorState {
  return action.type === "reset" ? initialState() : feed(state, action.key);
}

/** A free-practice editor that takes vim keys from the keyboard. */
export function Practice() {
  const [state, dispatch] = useReducer(reducer, undefined, initialState);
  const [focused, setFocused] = useState(false);
  const captureRef = useRef<HTMLTextAreaElement>(null);
  const sectionRef = useRef<HTMLElement>(null);

  const focus = useCallback(
    () => captureRef.current?.focus({ preventScroll: true }),
    [],
  );

  useEffect(() => {
    focus();
    const apple = isApple(navigator);
    const onKeyDown = (event: KeyboardEvent): void => {
      const active = document.activeElement;
      // Leave keys alone while another control, such as a button, has focus.
      if (active && active !== document.body && active !== captureRef.current)
        return;
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.code === "KeyR"
      ) {
        event.preventDefault();
        dispatch({ type: "reset" });
        return;
      }
      const key = toVimKey(event, apple);
      if (key === null) return;
      event.preventDefault();
      if (active !== captureRef.current) focus();
      dispatch({ type: "key", key });
    };
    window.addEventListener("keydown", onKeyDown);
    // Keys typed before this point are not seen; tests wait for the flag.
    sectionRef.current?.setAttribute("data-ready", "true");
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focus]);

  return (
    <section
      ref={sectionRef}
      className="practice"
      onMouseDown={(event) => {
        event.preventDefault();
        focus();
      }}
    >
      <textarea
        ref={captureRef}
        className="key-capture"
        aria-label="Vim editor. Type vim commands."
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        readOnly
        value=""
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      <Buffer state={state} focused={focused} />
      <p className="focus-hint" data-visible={!focused}>
        click or press any key to focus
      </p>
      <FullscreenControl />
    </section>
  );
}
