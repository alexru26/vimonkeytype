"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ownSnippet } from "@/content/own";
import type { TextChoice } from "@/content/sources";
import { presetOf } from "@/skills/presets";
import type { Settings } from "@/storage/settings";
import { PresetPicker } from "./PresetPicker";
import { SkillPicker } from "./SkillPicker";
import { TestBar, type PanelId } from "./TestBar";
import { TestRunner } from "./TestRunner";
import { TextPicker } from "./TextPicker";
import { useShortcutCapture } from "./FullscreenControl";
import { keptNotice, unavailableSkills } from "./fullscreen";
import { idleNotice, noTextNotice } from "./idle";
import { useOwnTexts } from "./ownTextsStore";
import { usePresets } from "./presetsStore";
import { updateSettings, useOwnChanges, useSettings } from "./settingsStore";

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
  /** What this tab had asked for by then. */
  readonly asked: string;
  /** The test has had its first key. */
  readonly started: boolean;
  readonly settings: Settings;
  readonly texts: TextChoice;
}

/** The practice screen: test settings, the test itself and its results. */
export function PracticeScreen() {
  const settings = useSettings();
  const capture = useShortcutCapture();
  const unavailable = unavailableSkills(capture);
  // What tests practice: the chosen skills this browser has the keys for.
  const practiced = useMemo<Settings>(
    () => ({
      ...settings,
      groups: settings.groups.filter((id) => !unavailable.has(id)),
    }),
    [settings, unavailable],
  );
  const hydrated = useHydrated();
  const [restarts, setRestarts] = useState(0);
  const [panel, setPanel] = useState<PanelId | null>(null);
  const picking = panel !== null;
  const captureRef = useRef<HTMLTextAreaElement>(null);
  const own = useOwnTexts();
  const presets = usePresets()?.items ?? [];
  const { sources } = settings;
  const withOwn = sources.includes("own");
  // The first test waits for the person's own texts, unless they are off.
  const ready = hydrated && (own !== null || !withOwn);
  const texts = useMemo<TextChoice>(
    () => ({ sources, own: withOwn ? (own?.items ?? []).map(ownSnippet) : [] }),
    [sources, withOwn, own],
  );

  // A new test whenever the settings change or a restart is asked for. The
  // test on screen fades out first, and quick changes in a row start one
  // test, not one each. Skill and text changes wait for the panel to close,
  // and what another tab changes waits until a started test is left.
  const asked = `${useOwnChanges()}#${own?.revision}#${restarts}`;
  const wanted = `${JSON.stringify(practiced)}#${withOwn ? own?.revision : ""}#${restarts}`;
  const [shown, setShown] = useState<Shown | null>(null);
  if (ready && shown === null)
    setShown({
      key: wanted,
      asked,
      started: false,
      settings: practiced,
      texts,
    });
  if (shown?.key === wanted && shown.asked !== asked)
    setShown({ ...shown, asked });
  const fading =
    !picking &&
    shown !== null &&
    shown.key !== wanted &&
    !(shown.started && shown.asked === asked);
  useEffect(() => {
    if (!fading) return;
    const timer = setTimeout(
      () =>
        setShown({
          key: wanted,
          asked,
          started: false,
          settings: practiced,
          texts,
        }),
      FADE_MS,
    );
    return () => clearTimeout(timer);
  }, [fading, wanted, asked, practiced, texts]);
  const start = useCallback(
    () => setShown((test) => test && { ...test, started: true }),
    [],
  );

  const restart = useCallback(() => setRestarts((n) => n + 1), []);
  const change = useCallback((c: Partial<Settings>) => updateSettings(c), []);
  const focus = useCallback(
    () => captureRef.current?.focus({ preventScroll: true }),
    [],
  );
  const closePanel = useCallback(() => setPanel(null), []);
  const togglePanel = useCallback(
    (id: PanelId) => setPanel(panel === id ? null : id),
    [panel],
  );
  const opened = shown !== null;
  useEffect(() => {
    if (opened && !picking) focus();
  }, [opened, picking, focus]);

  return (
    <div
      className="practice-screen"
      data-hydrated={ready}
      data-picking={picking}
    >
      <div className="bar-area">
        <TestBar
          settings={practiced}
          preset={
            presetOf(practiced.groups, settings.flavor, presets, unavailable)
              ?.name ?? null
          }
          onChange={change}
          openPanel={panel}
          onTogglePanel={togglePanel}
          onDone={focus}
        />
        <SkillPicker
          category={panel === "texts" || panel === "presets" ? null : panel}
          selected={settings.groups}
          flavor={settings.flavor}
          texts={texts}
          onChange={(groups) => change({ groups })}
          onClose={closePanel}
        />
        <PresetPicker
          open={panel === "presets"}
          selected={settings.groups}
          flavor={settings.flavor}
          own={presets}
          onPick={(groups) => {
            change({ groups });
            closePanel();
          }}
          onClose={closePanel}
        />
        <TextPicker
          open={panel === "texts"}
          sources={sources}
          own={own?.items ?? []}
          notice={
            noTextNotice(texts) ??
            idleNotice(practiced.groups, settings.flavor, texts)
          }
          onChange={(next) => change({ sources: next })}
          onClose={closePanel}
        />
      </div>
      <div className="runner" data-fading={fading} inert={picking}>
        {shown && (
          <TestRunner
            key={shown.key}
            settings={shown.settings}
            texts={shown.texts}
            kept={keptNotice(settings.groups, capture)}
            captureRef={captureRef}
            onStart={start}
            onRestart={restart}
          />
        )}
      </div>
    </div>
  );
}
