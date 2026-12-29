"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { readBackup, type Additions, type ReadBackup } from "@/storage/backup";
import { MAX_MAPPINGS } from "@/storage/settings";
import { parseMappings } from "@/vim";
import { FlavorToggle } from "./FlavorToggle";
import { PanelCheck } from "./Panel";
import { ThemeToggle } from "./ThemeToggle";
import { makeBackup, restoreBackup } from "./dataStore";
import { count, listOf } from "./format";
import { PALETTES, type Palette } from "./palettes";
import { updateSettings, useSettings } from "./settingsStore";
import { isPalette, isTheme } from "./theme";
import { setPalette, usePalette } from "./themeStore";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="page-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Setting({
  name,
  about,
  children,
}: {
  name: string;
  about: string;
  children: ReactNode;
}) {
  return (
    <div className="setting">
      <div>
        <h3>{name}</h3>
        <p className="page-about">{about}</p>
      </div>
      {children}
    </div>
  );
}

const SWATCHES = ["fg", "link", "insert", "target", "error"] as const;

/** A palette to choose, drawn in its own colors. */
function PaletteCard({
  palette,
  checked,
}: {
  palette: Palette;
  checked: boolean;
}) {
  const color = (name: keyof Palette["colors"]): string =>
    `light-dark(${palette.colors[name].join(",")})`;
  return (
    <label
      className="palette"
      style={{ background: color("bg"), color: color("fg") }}
    >
      <input
        type="radio"
        name="palette"
        value={palette.id}
        checked={checked}
        onChange={() =>
          setPalette(
            PALETTES.find((p) => p.id === palette.id)?.id ?? PALETTES[0].id,
          )
        }
      />
      <span className="palette-name">{palette.name}</span>
      <span className="palette-colors" aria-hidden="true">
        {SWATCHES.map((name) => (
          <span key={name} style={{ background: color(name) }} />
        ))}
      </span>
    </label>
  );
}

/** At most this many problems are listed at once. */
const PROBLEMS_SHOWN = 5;

function Mappings() {
  const { mappings: source } = useSettings();
  const { mappings, problems } = useMemo(() => parseMappings(source), [source]);
  const more = problems.length - PROBLEMS_SHOWN;
  return (
    <div className="mappings">
      <p className="page-about" id="mappings-about">
        lines from your vimrc, such as <code>inoremap jk &lt;Esc&gt;</code> or{" "}
        <code>let mapleader = &quot; &quot;</code>. nmap, xmap, vmap, omap,
        imap, map and their noremap forms are read. hints keep showing the
        default keys, unless you mapped one to something else
      </p>
      <textarea
        className="text-input text-source"
        aria-label="key mappings"
        aria-describedby="mappings-about"
        rows={8}
        wrap="off"
        maxLength={MAX_MAPPINGS}
        value={source}
        placeholder={'let mapleader = " "\nnnoremap H ^\nnnoremap L $'}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        onChange={(event) => updateSettings({ mappings: event.target.value })}
      />
      <div role="status" data-testid="mappings-status">
        {source.trim() !== "" && (
          <p className="page-about">
            {count(mappings.length, "mapping")} in use
          </p>
        )}
        {problems.length > 0 && (
          <ul className="problems">
            {problems.slice(0, PROBLEMS_SHOWN).map((p) => (
              <li key={p.line}>
                line {p.line}: {p.message}
              </li>
            ))}
            {more > 0 && <li>and {count(more, "more line")}</li>}
          </ul>
        )}
      </div>
    </div>
  );
}

/** What a backup holds or an import added, in words. */
function amounts(
  kept: Pick<Additions, "results" | "presets" | "texts">,
): string {
  const parts = [
    [kept.results.length, "test"],
    [kept.presets.length, "preset"],
    [kept.texts.length, "text"],
  ] as const;
  const some = parts.filter(([n]) => n > 0).map(([n, name]) => count(n, name));
  return some.length > 0 ? listOf(some) : "nothing new";
}

/** What importing the backup takes the place of. */
function replaced({ settings, theme, palette }: ReadBackup["data"]): string[] {
  return [
    ...(settings ? ["settings"] : []),
    ...(isTheme(theme) || isPalette(palette) ? ["theme"] : []),
    ...(settings?.mappings !== undefined ? ["key mappings"] : []),
  ];
}

function importedNote(added: Additions): string {
  const { textsLeftOut, presetsLeftOut } = added;
  const over = [
    ...(presetsLeftOut > 0 ? [count(presetsLeftOut, "preset")] : []),
    ...(textsLeftOut > 0 ? [count(textsLeftOut, "text")] : []),
  ];
  return [
    `added ${amounts(added)}`,
    ...(over.length > 0 ? [`no room for ${listOf(over)}`] : []),
  ].join(". ");
}

type Import =
  | { readonly step: "idle" | "working"; readonly note: string }
  | { readonly step: "asking"; readonly backup: ReadBackup };

function Backup() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<Import>({ step: "idle", note: "" });
  const say = (note: string): void => setState({ step: "idle", note });
  const fail =
    (note: string) =>
    (error: unknown): void => {
      console.warn(note, error);
      say(note);
    };

  const download = async (): Promise<void> => {
    const now = new Date();
    const text = await makeBackup(now);
    const url = URL.createObjectURL(
      new Blob([text], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `vimonkeytype-${now.toISOString().slice(0, 10)}.json`;
    link.click();
    // Some browsers read the file only after the click is over.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    say("exported");
  };

  const choose = async (file: File): Promise<void> => {
    const backup = readBackup(await file.text());
    if (backup === "not a backup")
      say(`${file.name} is not a backup of this site`);
    else if (backup === "newer version")
      say("this backup comes from a newer version of the site");
    else setState({ step: "asking", backup });
  };

  return (
    <div className="backup">
      <p className="page-about">
        saved only in this browser. export a backup to keep it safe or move it
      </p>
      <div className="backup-buttons">
        <button
          type="button"
          className="text-button"
          disabled={state.step === "working"}
          onClick={() =>
            void download().catch(fail("could not read your data"))
          }
        >
          export a backup
        </button>
        <button
          type="button"
          className="text-button"
          disabled={state.step === "working"}
          onClick={() => inputRef.current?.click()}
        >
          import a backup
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="application/json,.json"
          aria-label="backup file"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            // Choosing the same file again is a change too.
            event.target.value = "";
            if (file) void choose(file).catch(fail("could not read the file"));
          }}
        />
      </div>
      <div role="status" data-testid="backup-status">
        {state.step === "asking" ? (
          <div className="backup-ask">
            <p>
              this backup has{" "}
              {amounts(state.backup.data).replace(
                "nothing new",
                "no tests, presets or texts",
              )}
              {state.backup.unreadable > 0 &&
                `, and ${count(state.backup.unreadable, "item")} that cannot be read`}
              . importing adds what you do not have yet
              {replaced(state.backup.data).length > 0 &&
                ` and replaces your ${listOf(replaced(state.backup.data))}`}
            </p>
            <div className="backup-buttons">
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  const { backup } = state;
                  setState({ step: "working", note: "importing" });
                  restoreBackup(backup)
                    .then((added) => say(importedNote(added)))
                    .catch(fail("could not import. nothing was added"));
                }}
              >
                import
              </button>
              <button
                type="button"
                className="picker-link"
                onClick={() => say("")}
              >
                cancel
              </button>
            </div>
          </div>
        ) : (
          state.note && <p className="page-about">{state.note}</p>
        )}
      </div>
    </div>
  );
}

/** The settings page. Every change is saved at once. */
export function SettingsView() {
  const settings = useSettings();
  const palette = usePalette();
  return (
    // Until React runs the page, what is typed or chosen here would be lost.
    <fieldset className="settings" disabled={palette === null}>
      <Section title="appearance">
        <Setting name="theme" about="system follows your device">
          <ThemeToggle />
        </Setting>
        <Setting
          name="colors"
          about="each has a light and a dark version, which the theme picks"
        >
          <fieldset className="palettes">
            <legend className="visually-hidden">colors</legend>
            {PALETTES.map((p) => (
              <PaletteCard key={p.id} palette={p} checked={p.id === palette} />
            ))}
          </fieldset>
        </Setting>
      </Section>
      <Section title="practice">
        <Setting
          name="editor"
          about="whose defaults to practice. neovim adds a few mappings and plugins"
        >
          <FlavorToggle />
        </Setting>
        <PanelCheck
          name="show hints"
          checked={settings.hints}
          onChange={(hints) => updateSettings({ hints })}
        >
          <span className="picker-keys page-about">
            the fewest keys for each task, as soon as it appears
          </span>
        </PanelCheck>
      </Section>
      <Section title="key mappings">
        <Mappings />
      </Section>
      <Section title="your data">
        <Backup />
      </Section>
      <Section title="about">
        <p className="page-about">
          the code is on{" "}
          <a href="https://github.com/alexru26/vimonkeytype">github</a>, where
          you can also report problems. see the{" "}
          {/* Relative, so it works under any base path. */}
          <a href="../licenses.txt">licenses</a>
        </p>
      </Section>
    </fieldset>
  );
}
