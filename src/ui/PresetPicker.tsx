"use client";

import { useRef, useState } from "react";
import { flavorGroups, type GroupId } from "@/skills/catalog";
import {
  BUILT_IN_PRESETS,
  MAX_PRESETS,
  MAX_PRESET_NAME,
  sameSkills,
  skillNames,
  type Preset,
  type StoredPreset,
} from "@/skills/presets";
import type { Flavor } from "@/vim";
import { useShortcutCapture } from "./FullscreenControl";
import { Panel } from "./Panel";
import { count } from "./format";
import { unavailableSkills } from "./fullscreen";
import { removePreset, storePreset } from "./presetsStore";

/** A field for a preset's name, which Enter or the button saves. */
function NameForm({
  label,
  start,
  button,
  autoFocus = false,
  disabled = false,
  onSave,
  onCancel,
}: {
  label: string;
  start: string;
  button: string;
  autoFocus?: boolean;
  disabled?: boolean;
  onSave: (name: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(start);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const ready = name.trim() !== "" && !saving && !disabled;
  return (
    <form
      className="preset-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        ref.current?.focus();
        setSaving(true);
        setFailed(false);
        onSave(name.trim())
          .then(() => setName(start))
          .catch((error: unknown) => {
            console.warn("Could not save the preset", error);
            setFailed(true);
          })
          .finally(() => setSaving(false));
      }}
    >
      <input
        ref={ref}
        type="text"
        className="text-input"
        aria-label={label}
        placeholder={label}
        value={name}
        maxLength={MAX_PRESET_NAME}
        autoComplete="off"
        autoFocus={autoFocus}
        disabled={disabled}
        onChange={(event) => setName(event.target.value)}
      />
      <button type="submit" className="text-button" disabled={!ready}>
        {button}
      </button>
      {onCancel && (
        <button type="button" className="picker-link" onClick={onCancel}>
          cancel
        </button>
      )}
      {failed && (
        <p className="text-problems" role="status">
          could not save. this browser may block site data
        </p>
      )}
    </form>
  );
}

/** A preset to pick, with its skills listed below its name. */
function PresetButton({
  preset,
  active,
  flavor,
  unavailable,
  onPick,
}: {
  preset: Preset;
  active: boolean;
  flavor: Flavor;
  unavailable: ReadonlySet<GroupId>;
  onPick: () => void;
}) {
  const offered = flavorGroups(preset.groups, flavor);
  const names = skillNames(
    offered.filter((id) => !unavailable.has(id)),
    flavor,
  );
  return (
    <button
      type="button"
      className="preset"
      aria-pressed={active}
      disabled={names.length === 0}
      onClick={onPick}
    >
      <span className="preset-name">{preset.name}</span>
      <span className="preset-skills" title={names.join(", ")}>
        {names.length === 0
          ? offered.length === 0
            ? `nothing ${flavor} has`
            : "this browser keeps its keys"
          : names.length <= 4
            ? names.join(", ")
            : count(names.length, "skill")}
      </span>
    </button>
  );
}

function OwnPreset({
  preset,
  active,
  flavor,
  unavailable,
  onPick,
}: {
  preset: StoredPreset;
  active: boolean;
  flavor: Flavor;
  unavailable: ReadonlySet<GroupId>;
  onPick: () => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  // The control with the focus is about to go, so keep it in the panel.
  const keepFocus = (): void =>
    ref.current?.closest<HTMLElement>(".panel")?.focus();
  if (renaming) {
    return (
      <li ref={ref}>
        <NameForm
          label={`new name for ${preset.name}`}
          start={preset.name}
          button="rename"
          autoFocus
          onSave={async (name) => {
            await storePreset({ ...preset, name }, preset.id);
            keepFocus();
            setRenaming(false);
          }}
          onCancel={() => {
            keepFocus();
            setRenaming(false);
          }}
        />
      </li>
    );
  }
  return (
    <li ref={ref} className="preset-own">
      <PresetButton
        preset={preset}
        active={active}
        flavor={flavor}
        unavailable={unavailable}
        onPick={onPick}
      />
      <span className="preset-links">
        <button
          type="button"
          className="picker-link"
          aria-label={`rename ${preset.name}`}
          onClick={() => setRenaming(true)}
        >
          rename
        </button>
        <button
          type="button"
          className="picker-link"
          data-asking={asking}
          aria-label={
            asking ? `really delete ${preset.name}` : `delete ${preset.name}`
          }
          onClick={() => {
            if (!asking) return setAsking(true);
            keepFocus();
            removePreset(preset.id).catch((error: unknown) => {
              console.warn("Could not delete the preset", error);
              setFailed(true);
            });
          }}
          onBlur={() => setAsking(false)}
        >
          {failed ? "failed" : asking ? "really?" : "delete"}
        </button>
      </span>
    </li>
  );
}

/** Named skill selections, in a panel below the test bar. */
export function PresetPicker({
  open,
  selected,
  flavor,
  own,
  onPick,
  onClose,
}: {
  open: boolean;
  selected: readonly GroupId[];
  flavor: Flavor;
  own: readonly StoredPreset[];
  /** Selects a preset's skills. */
  onPick: (groups: readonly GroupId[]) => void;
  onClose: () => void;
}) {
  const unavailable = unavailableSkills(useShortcutCapture());
  const chosen = flavorGroups(selected, flavor).filter(
    (id) => !unavailable.has(id),
  ).length;
  const active = (preset: Preset): boolean =>
    chosen > 0 && sameSkills(preset.groups, selected, flavor, unavailable);
  const full = own.length >= MAX_PRESETS;
  return (
    <Panel view={open ? "presets" : null} label="presets" onClose={onClose}>
      <div className="picker-body">
        <header className="picker-header">
          <h2>presets</h2>
        </header>
        <section className="picker-section">
          <h3>ready made</h3>
          <ul className="preset-grid">
            {BUILT_IN_PRESETS.map((preset) => (
              <li key={preset.name}>
                <PresetButton
                  preset={preset}
                  active={active(preset)}
                  flavor={flavor}
                  unavailable={unavailable}
                  onPick={() => onPick(preset.groups)}
                />
              </li>
            ))}
          </ul>
        </section>
        <section className="picker-section">
          <h3>
            yours{" "}
            <span className="counter" data-testid="presets-counter">
              {own.length}/{MAX_PRESETS}
            </span>
          </h3>
          {own.length > 0 && (
            <ul className="preset-grid" data-testid="own-presets">
              {own.map((preset) => (
                <OwnPreset
                  key={preset.id}
                  preset={preset}
                  active={active(preset)}
                  flavor={flavor}
                  unavailable={unavailable}
                  onPick={() => onPick(preset.groups)}
                />
              ))}
            </ul>
          )}
          <NameForm
            label={
              chosen === 0
                ? "choose skills to save them"
                : full
                  ? "delete a preset to save another"
                  : `name for the ${count(chosen, "chosen skill")}`
            }
            start=""
            button="save"
            disabled={chosen === 0 || full}
            onSave={(name) => storePreset({ name, groups: selected }, null)}
          />
        </section>
        <footer className="picker-footer">
          a preset is a set of skills. <kbd>esc</kbd> closes
        </footer>
      </div>
    </Panel>
  );
}
