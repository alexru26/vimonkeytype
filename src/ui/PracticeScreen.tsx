"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { CategoryId } from "@/skills/catalog";
import type { Settings } from "@/storage/settings";
import { SkillPicker } from "./SkillPicker";
import { TestBar } from "./TestBar";
import { TestRunner } from "./TestRunner";
import { updateSettings, useSettings } from "./settingsStore";

/** How long the old test fades out before the next one starts. */
const FADE_MS = 150;

const noSubscription = (): (() => void) => () => undefined;

/** False while prerendering and hydrating, when saved settings are unknown. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

interface Shown {
  readonly key: string;
  readonly settings: Settings;
}

/** The practice screen: test settings, the test itself and its results. */
export function PracticeScreen() {
  const settings = useSettings();
  const hydrated = useHydrated();
  const [restarts, setRestarts] = useState(0);
  const [category, setCategory] = useState<CategoryId | null>(null);
  const picking = category !== null;
  const captureRef = useRef<HTMLTextAreaElement>(null);

  // A new test whenever the settings change or a restart is asked for. The
  // test on screen fades out first, and quick changes in a row start one
  // test, not one each. Skill changes wait for the panel to close.
  const wanted = `${JSON.stringify(settings)}#${restarts}`;
  const [shown, setShown] = useState<Shown | null>(null);
  if (hydrated && shown === null) setShown({ key: wanted, settings });
  const fading = !picking && shown !== null && shown.key !== wanted;
  useEffect(() => {
    if (!fading) return;
    const timer = setTimeout(
      () => setShown({ key: wanted, settings }),
      FADE_MS,
    );
    return () => clearTimeout(timer);
  }, [fading, wanted, settings]);

  const restart = useCallback(() => setRestarts((n) => n + 1), []);
  const change = useCallback((c: Partial<Settings>) => updateSettings(c), []);
  const focus = useCallback(
    () => captureRef.current?.focus({ preventScroll: true }),
    [],
  );
  const closePicker = useCallback(() => setCategory(null), []);
  const toggleCategory = useCallback(
    (id: CategoryId) => setCategory(category === id ? null : id),
    [category],
  );
  useEffect(() => {
    if (!picking) focus();
  }, [picking, focus]);

  return (
    <div
      className="practice-screen"
      data-hydrated={hydrated}
      data-picking={picking}
    >
      <div className="bar-area">
        <TestBar
          settings={settings}
          onChange={change}
          openCategory={category}
          onToggleCategory={toggleCategory}
          onDone={focus}
        />
        <SkillPicker
          category={category}
          selected={settings.groups}
          flavor={settings.flavor}
          onChange={(groups) => change({ groups })}
          onClose={closePicker}
        />
      </div>
      <div className="runner" data-fading={fading} inert={picking}>
        {shown && (
          <TestRunner
            key={shown.key}
            settings={shown.settings}
            captureRef={captureRef}
            onRestart={restart}
          />
        )}
      </div>
    </div>
  );
}
