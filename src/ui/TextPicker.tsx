"use client";

import { useRef, useState } from "react";
import {
  MAX_NAME,
  MAX_OWN_CHARACTERS,
  MAX_OWN_COLUMNS,
  MAX_OWN_LINES,
  MAX_OWN_TEXTS,
  OWN_LANGUAGES,
  checkText,
  type OwnText,
  type StoredText,
} from "@/content/own";
import { SOURCES, type SourceId } from "@/content/sources";
import { Panel, PanelCheck, PanelHeader } from "./Panel";
import { removeText, storeText } from "./ownTextsStore";

/** A text being written, kept while the panel is closed. */
interface Draft {
  /** The text being edited, or null for a new one. */
  readonly id: number | null;
  readonly name: string;
  readonly language: string;
  readonly source: string;
}

const EMPTY: Draft = { id: null, name: "", language: "english", source: "" };

function languageName(id: string): string {
  return OWN_LANGUAGES.find(([known]) => known === id)?.[1] ?? id;
}

/** How much of a limit is used, in red once it is over. */
function Counter({
  used,
  limit,
  unit = "",
  testId,
}: {
  used: number;
  limit: number;
  unit?: string;
  testId: string;
}) {
  return (
    <span className="counter" data-over={used > limit} data-testid={testId}>
      {used}/{limit}
      {unit && ` ${unit}`}
    </span>
  );
}

/** The form for a new text or one to edit. */
function TextForm({
  draft,
  onChange,
  onSave,
  onCancel,
}: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  onSave: (text: OwnText) => Promise<void>;
  onCancel: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const { lines, columns, characters, problems } = checkText(draft.source);
  const ready = lines.length > 0 && problems.length === 0 && !saving;
  const save = (): void => {
    if (!ready) return;
    setSaving(true);
    setFailed(false);
    // Without a name, a text goes by its first line.
    const name = draft.name.trim() || (lines[0] ?? "").trim();
    onSave({
      name: name.slice(0, MAX_NAME).trim(),
      language: draft.language,
      lines,
    }).catch((error: unknown) => {
      console.warn("Could not save the text", error);
      setSaving(false);
      setFailed(true);
    });
  };
  return (
    <form
      className="text-form"
      aria-label={draft.id === null ? "new text" : "edit text"}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="text-form-row">
        <label className="text-field text-field-name">
          <span className="text-field-label">
            name
            <Counter
              used={draft.name.length}
              limit={MAX_NAME}
              testId="name-counter"
            />
          </span>
          <input
            type="text"
            className="text-input"
            value={draft.name}
            maxLength={MAX_NAME}
            placeholder="its first line"
            autoComplete="off"
            onChange={(event) =>
              onChange({ ...draft, name: event.target.value })
            }
          />
        </label>
        <label className="text-field">
          <span className="text-field-label">language</span>
          <select
            className="text-input"
            value={draft.language}
            onChange={(event) =>
              onChange({ ...draft, language: event.target.value })
            }
          >
            {OWN_LANGUAGES.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="text-field">
        <span className="text-field-label">
          text
          <span className="counters">
            <Counter
              used={lines.length}
              limit={MAX_OWN_LINES}
              unit="lines"
              testId="lines-counter"
            />
            <Counter
              used={columns}
              limit={MAX_OWN_COLUMNS}
              unit="columns"
              testId="columns-counter"
            />
            <Counter
              used={characters}
              limit={MAX_OWN_CHARACTERS}
              unit="characters"
              testId="characters-counter"
            />
          </span>
        </span>
        <textarea
          className="text-input text-source"
          data-autofocus
          rows={12}
          wrap="off"
          value={draft.source}
          placeholder="type or paste code or prose"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          onChange={(event) =>
            onChange({ ...draft, source: event.target.value })
          }
        />
      </label>
      <div className="text-form-end">
        <p className="text-problems" role="status" data-testid="text-problems">
          {failed && problems.length === 0
            ? "could not save. this browser may block site data"
            : problems.join(". ")}
        </p>
        <button type="button" className="picker-link" onClick={onCancel}>
          cancel
        </button>
        <button type="submit" className="text-button" disabled={!ready}>
          save
        </button>
      </div>
    </form>
  );
}

/** One of the person's texts, with buttons to edit and delete it. */
function TextRow({
  text,
  onEdit,
  onDelete,
}: {
  text: StoredText;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const [asking, setAsking] = useState(false);
  const { lines, language, name } = text;
  return (
    <li className="text-row" ref={ref}>
      <span className="text-name">{name}</span>
      <span className="text-about">
        {languageName(language)}, {lines.length}{" "}
        {lines.length === 1 ? "line" : "lines"}
      </span>
      <button
        type="button"
        className="picker-link"
        aria-label={`edit ${name}`}
        onClick={onEdit}
      >
        edit
      </button>
      <button
        type="button"
        className="picker-link"
        data-asking={asking}
        aria-label={asking ? `really delete ${name}` : `delete ${name}`}
        onClick={() => {
          if (!asking) return setAsking(true);
          // This button is about to go, so keep the focus in the panel.
          ref.current?.closest<HTMLElement>(".panel")?.focus();
          onDelete();
        }}
        onBlur={() => setAsking(false)}
      >
        {asking ? "really?" : "delete"}
      </button>
    </li>
  );
}

/**
 * Where the texts to practice on come from, and the person's own texts, in a
 * panel below the test bar.
 */
export function TextPicker({
  open,
  sources,
  own,
  notice,
  onChange,
  onClose,
}: {
  open: boolean;
  sources: readonly SourceId[];
  own: readonly StoredText[];
  /** What the chosen texts leave out, if anything. */
  notice: string | null;
  onChange: (sources: SourceId[]) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [failed, setFailed] = useState(false);
  const toggle = (id: SourceId, on: boolean): void =>
    onChange(
      SOURCES.map((s) => s.id).filter((s) =>
        s === id ? on : sources.includes(s),
      ),
    );
  const checks = (kind: "code" | "prose" | "own") => (
    <ul className="picker-grid">
      {SOURCES.filter((s) => s.kind === kind).map((s) => (
        <li key={s.id}>
          <PanelCheck
            name={s.name}
            checked={sources.includes(s.id)}
            onChange={(on) => toggle(s.id, on)}
          />
        </li>
      ))}
    </ul>
  );

  const save = async (text: OwnText): Promise<void> => {
    const id = draft?.id ?? null;
    await storeText(text, id);
    setDraft(null);
    // Someone who adds a text wants to practice on it.
    if (id === null) toggle("own", true);
  };

  return (
    <Panel
      view={open ? (draft ? "form" : "texts") : null}
      label="texts"
      onClose={onClose}
    >
      {draft ? (
        <div className="picker-body" key="form">
          <header className="picker-header">
            <h2>{draft.id === null ? "new text" : "edit text"}</h2>
          </header>
          <TextForm
            draft={draft}
            onChange={setDraft}
            onSave={save}
            onCancel={() => setDraft(null)}
          />
        </div>
      ) : (
        <div className="picker-body" key="texts">
          <PanelHeader
            title="texts"
            onAll={() => onChange(SOURCES.map((s) => s.id))}
            onNone={() => onChange([])}
          />
          <section className="picker-section">
            <h3>code</h3>
            {checks("code")}
          </section>
          <section className="picker-section">
            <h3>prose</h3>
            {checks("prose")}
          </section>
          <section className="picker-section">
            <h3>
              yours{" "}
              <Counter
                used={own.length}
                limit={MAX_OWN_TEXTS}
                testId="texts-counter"
              />
            </h3>
            {checks("own")}
            {own.length > 0 && (
              <ul className="text-list" data-testid="own-texts">
                {own.map((text) => (
                  <TextRow
                    key={text.id}
                    text={text}
                    onEdit={() =>
                      setDraft({ ...text, source: text.lines.join("\n") })
                    }
                    onDelete={() => {
                      setFailed(false);
                      removeText(text.id).catch((error: unknown) => {
                        console.warn("Could not delete the text", error);
                        setFailed(true);
                      });
                    }}
                  />
                ))}
              </ul>
            )}
            {failed && <p className="picker-notice">could not delete it</p>}
            <button
              type="button"
              className="text-button text-add"
              disabled={own.length >= MAX_OWN_TEXTS}
              onClick={() => setDraft(EMPTY)}
            >
              add a text
            </button>
          </section>
          {notice && (
            <p className="picker-notice" data-testid="texts-notice">
              {notice}
            </p>
          )}
          <footer className="picker-footer">
            your own texts stay in this browser. <kbd>esc</kbd> closes
          </footer>
        </div>
      )}
    </Panel>
  );
}
