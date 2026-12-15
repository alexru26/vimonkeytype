"use client";

import { useCallback, useState } from "react";
import type { Settings } from "@/storage/settings";
import { SkillPicker } from "./SkillPicker";
import { TestRunner } from "./TestRunner";
import { updateSettings, useSettings } from "./settingsStore";

/** The practice screen: test settings, the test itself and its results. */
export function PracticeScreen() {
  const settings = useSettings();
  const [run, setRun] = useState(0);
  const [picking, setPicking] = useState(false);
  const restart = useCallback(() => setRun((n) => n + 1), []);
  const change = useCallback((c: Partial<Settings>) => updateSettings(c), []);

  return (
    <>
      <TestRunner
        // A new test whenever the settings change or a restart is asked for.
        key={`${JSON.stringify(settings)}#${run}`}
        settings={settings}
        onChange={change}
        onRestart={restart}
        onOpenSkills={() => setPicking(true)}
      />
      <SkillPicker
        open={picking}
        selected={settings.groups}
        onChange={(groups) => change({ groups })}
        onClose={() => setPicking(false)}
      />
    </>
  );
}
