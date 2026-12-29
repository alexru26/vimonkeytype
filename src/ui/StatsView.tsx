"use client";

import Link from "next/link";
import {
  useEffect,
  useId,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { group, type Category, type GroupId } from "@/skills/catalog";
import { skillNames, skillsLabel, type Preset } from "@/skills/presets";
import { BEST_RUN, longestPerfectRun, skillBests } from "@/stats/bests";
import {
  onlyCategory,
  practicedCategories,
  skillTrends,
  type SkillTrend,
} from "@/stats/progress";
import { testName, type ResultRecord } from "@/stats/record";
import { loadResults } from "@/storage/results";
import { useShortcutCapture } from "./FullscreenControl";
import { LineChart, Sparkline, type ChartPoint } from "./LineChart";
import {
  count,
  day,
  duration,
  moment,
  percent,
  seconds,
  speed,
} from "./format";
import { unavailableSkills } from "./fullscreen";
import { usePresets } from "./presetsStore";

const ANY = "any";
/** Rows of the history shown at first, and more at a time. */
const PAGE = 20;

interface Option {
  readonly value: string;
  readonly name: string;
}

/** The different values of `of` in `records`, the most common ones first. */
function options(
  records: readonly ResultRecord[],
  of: (record: ResultRecord) => Option,
): Option[] {
  const counted = new Map<string, { option: Option; n: number }>();
  for (const record of records) {
    const option = of(record);
    const known = counted.get(option.value);
    if (known) known.n++;
    else counted.set(option.value, { option, n: 1 });
  }
  return [...counted.values()]
    .sort((a, b) => b.n - a.n)
    .map(({ option }) => option);
}

function Filter({
  label,
  any,
  options,
  value,
  onChange,
}: {
  label: string;
  any: string;
  options: readonly Option[];
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="filter">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className="text-input"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value={ANY}>{any}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.name}
          </option>
        ))}
      </select>
    </div>
  );
}

function Tile({
  label,
  about,
  children,
}: {
  label: string;
  about?: string;
  children: ReactNode;
}) {
  return (
    <div title={about}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** How a skill's average changed: "4% up" in words, for better or worse. */
function Change({
  now,
  before,
  better,
  format,
}: {
  now: number;
  before: number | undefined;
  /** Which way is better. */
  better: "higher" | "lower";
  format: (difference: number) => string;
}) {
  if (before === undefined) return null;
  const difference = now - before;
  const text = format(Math.abs(difference));
  // Nothing to say about a change that rounds to none.
  if (text === format(0)) return <span className="change">same</span>;
  const up = difference > 0;
  return (
    <span className="change" data-good={up === (better === "higher")}>
      <span aria-hidden="true">{up ? "↑" : "↓"}</span>
      <span className="visually-hidden">{up ? "up" : "down"}</span> {text}
    </span>
  );
}

function TrendRow({
  trend,
  best,
}: {
  trend: SkillTrend;
  /** Undefined before there are enough tasks for one. */
  best: number | undefined;
}) {
  const { points, recent, earlier } = trend;
  return (
    <tr>
      <th scope="row">{group(trend.group).name}</th>
      <td>{trend.tasks}</td>
      <td>
        {percent(recent.efficiency)}{" "}
        <Change
          now={recent.efficiency}
          before={earlier?.efficiency}
          better="higher"
          format={percent}
        />
      </td>
      <td className="cell-line">
        <Sparkline values={points.map((p) => p.efficiency)} />
      </td>
      <td>
        {seconds(recent.msPerTask)}{" "}
        <Change
          now={recent.msPerTask}
          before={earlier?.msPerTask}
          better="lower"
          format={seconds}
        />
      </td>
      <td className="cell-line">
        <Sparkline values={points.map((p) => p.msPerTask)} />
      </td>
      <td className="cell-strong">{best !== undefined && seconds(best)}</td>
    </tr>
  );
}

function Section({
  title,
  about,
  children,
}: {
  title: string;
  about?: string;
  children: ReactNode;
}) {
  return (
    <section className="page-section">
      <h2>{title}</h2>
      {about && <p className="page-about">{about}</p>}
      {children}
    </section>
  );
}

/** A selection's label, with no line break between a name and its count. */
function SkillsCell({ label }: { label: string }) {
  return (
    <td className="cell-skills">{label.replace(/ (?=\d+\/\d)/g, "\u00a0")}</td>
  );
}

/** How each skill went in one test, only those of `category` if there is one. */
function SkillScores({
  record,
  category,
}: {
  record: ResultRecord;
  category: Category | null;
}) {
  const { byGroup } = record.results;
  const scored = new Set(byGroup.map((g) => g.group));
  const left = skillNames(
    record.groups.filter(
      (id) =>
        !scored.has(id) && (!category || group(id).category === category.id),
    ),
    record.flavor,
  );
  return (
    <div className="history-skills">
      {byGroup.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th scope="col">skill</th>
              <th scope="col">tasks</th>
              <th scope="col">efficiency</th>
              <th scope="col">per task</th>
            </tr>
          </thead>
          <tbody>
            {byGroup.map((g) => (
              <tr key={g.group}>
                <th scope="row">{group(g.group).name}</th>
                <td>{g.tasks}</td>
                <td>{percent(g.efficiency)}</td>
                <td>{seconds(g.msPerTask)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {left.length > 0 && <p>chosen, but in no task: {left.join(", ")}</p>}
    </div>
  );
}

/** A past test, which opens to show how each skill went. */
function HistoryRow({
  record,
  category,
  presets,
  unavailable,
}: {
  record: ResultRecord;
  category: Category | null;
  presets: readonly Preset[];
  unavailable: ReadonlySet<GroupId>;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { groups, flavor, results } = record;
  // The button's clicks end up here too. Those always count, as pressing it
  // leaves a selection as it was.
  const toggle = ({ target }: MouseEvent): void => {
    const onButton = target instanceof Element && target.closest("button");
    if (onButton || getSelection()?.isCollapsed !== false) setOpen(!open);
  };
  return (
    <>
      <tr className="history-row" onClick={toggle}>
        <th scope="row">
          <button
            type="button"
            className="history-button"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
          >
            {moment(record.date)}
          </button>
        </th>
        <td>{testName(record.test)}</td>
        <SkillsCell label={skillsLabel(groups, flavor, presets, unavailable)} />
        <td>{flavor}</td>
        <td>{record.hints ? "on" : "off"}</td>
        <td className="cell-strong">{speed(results.tasksPerMinute)}</td>
        <td>{percent(results.efficiency)}</td>
        <td>{results.tasks}</td>
        <td>{results.mistakes}</td>
      </tr>
      {open && (
        <tr id={id} className="history-detail">
          <td colSpan={9}>
            <SkillScores record={record} category={category} />
          </td>
        </tr>
      )}
    </>
  );
}

/**
 * Everything about the tests `records` has, which are at least one. With a
 * `category` they only have its tasks (see `onlyCategory`).
 */
function Overview({
  records,
  category,
  presets,
}: {
  records: readonly ResultRecord[];
  category: Category | null;
  presets: readonly Preset[];
}) {
  const unavailable = unavailableSkills(useShortcutCapture());
  const [shown, setShown] = useState(PAGE);
  const newest = useMemo(() => [...records].reverse(), [records]);
  const bests = useMemo(() => skillBests(records), [records]);
  const perfect = useMemo(() => longestPerfectRun(records), [records]);
  const trends = useMemo(
    () =>
      skillTrends(records).filter(
        (t) => !category || group(t.group).category === category.id,
      ),
    [records, category],
  );
  const total = (of: (r: ResultRecord) => number): number =>
    records.reduce((n, r) => n + of(r), 0);
  const typed = total((r) => r.results.keystrokes);
  const practiced = total((r) => r.results.durationMs);
  const line = (of: (r: ResultRecord) => number): ChartPoint[] =>
    records.map((r, i) => ({
      x: i,
      y: of(r),
      name: [
        testName(r.test),
        ...(category ? [count(r.results.tasks, "task")] : []),
        moment(r.date),
      ].join(", "),
    }));
  const first = records[0];
  const last = records.at(-1);
  const ends = [
    first ? day(first.date) : "",
    last ? day(last.date) : "",
  ] as const;

  return (
    <>
      <dl className="tiles" data-testid="tiles">
        <Tile label="tests">{records.length}</Tile>
        <Tile label="tasks">{total((r) => r.results.tasks)}</Tile>
        <Tile label="practiced">{duration(practiced)}</Tile>
        {category ? (
          // A test may have one quick task of a category, which is no best.
          <Tile label="average tpm">
            {speed(
              practiced === 0
                ? 0
                : total((r) => r.results.tasks) / (practiced / 60_000),
            )}
          </Tile>
        ) : (
          <Tile label="best tpm">
            {speed(Math.max(...records.map((r) => r.results.tasksPerMinute)))}
          </Tile>
        )}
        <Tile label="efficiency">
          {percent(
            typed === 0
              ? 0
              : Math.min(1, total((r) => r.results.optimal) / typed),
          )}
        </Tile>
        <Tile
          label="perfect in a row"
          about="most tasks in a row done with the fewest keys"
        >
          {perfect}
        </Tile>
      </dl>

      {records.length > 1 && (
        <Section title="over time">
          <div className="chart-pair" data-testid="stats-charts">
            <LineChart
              title="tasks per minute, test by test"
              points={line((r) => r.results.tasksPerMinute)}
              format={speed}
              height={180}
              ends={ends}
              focusable
            />
            <LineChart
              title="efficiency, test by test"
              points={line((r) => r.results.efficiency)}
              format={percent}
              top={1}
              height={180}
              ends={ends}
              focusable
            />
          </div>
        </Section>
      )}

      <Section
        title="skills"
        about={`your recent tests against earlier ones, and your fastest ${BEST_RUN} tasks in a row`}
      >
        <div className="table-scroll">
          <table className="table" data-testid="trends">
            <thead>
              <tr>
                <th scope="col">skill</th>
                <th scope="col">tasks</th>
                <th scope="col" colSpan={2}>
                  efficiency
                </th>
                <th scope="col" colSpan={2}>
                  per task
                </th>
                <th scope="col">best {BEST_RUN} in a row</th>
              </tr>
            </thead>
            <tbody>
              {trends.map((trend) => (
                <TrendRow
                  key={trend.group}
                  trend={trend}
                  best={bests.get(trend.group)}
                />
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="history" about="open a test to see how each skill went">
        <div className="table-scroll">
          <table className="table" data-testid="history">
            <thead>
              <tr>
                <th scope="col">when</th>
                <th scope="col">test</th>
                <th scope="col">skills</th>
                <th scope="col">editor</th>
                <th scope="col">hints</th>
                <th scope="col">tpm</th>
                <th scope="col">efficiency</th>
                <th scope="col">tasks</th>
                <th scope="col">mistakes</th>
              </tr>
            </thead>
            <tbody>
              {newest.slice(0, shown).map((record, i) => (
                <HistoryRow
                  key={`${record.date} ${newest.length - i}`}
                  record={record}
                  category={category}
                  presets={presets}
                  unavailable={unavailable}
                />
              ))}
            </tbody>
          </table>
        </div>
        {newest.length > shown && (
          <button
            type="button"
            className="text-button"
            onClick={() => setShown(shown + 5 * PAGE)}
          >
            show more
          </button>
        )}
      </Section>
    </>
  );
}

/** The stats page: past tests, and how each skill goes. */
export function StatsView() {
  const presetList = usePresets();
  const [records, setRecords] = useState<
    readonly ResultRecord[] | "failed" | null
  >(null);
  const [test, setTest] = useState(ANY);
  const [skills, setSkills] = useState(ANY);
  const [hints, setHints] = useState(ANY);

  useEffect(() => {
    let left = false;
    loadResults().then(
      (loaded) => !left && setRecords(loaded),
      (error: unknown) => {
        console.warn("Could not read the results", error);
        if (!left) setRecords("failed");
      },
    );
    return () => {
      left = true;
    };
  }, []);

  const presets = presetList?.items;
  const all = useMemo(
    () => (records === null || records === "failed" ? [] : records),
    [records],
  );
  const categories = useMemo(() => practicedCategories(all), [all]);
  const category = categories.find((c) => c.id === skills) ?? null;
  const shown = useMemo(() => {
    const matching = all.filter(
      (r) =>
        (test === ANY || testName(r.test) === test) &&
        (hints === ANY || r.hints === (hints === "on")),
    );
    return category
      ? matching
          .map((r) => onlyCategory(r, category.id))
          .filter((r) => r !== null)
      : matching;
  }, [all, test, category, hints]);

  if (records === null || !presets)
    return <p className="notice loading">reading your results</p>;
  if (records === "failed")
    return (
      <p className="notice" data-testid="stats-empty">
        could not read your results. this browser may block site data
      </p>
    );
  if (records.length === 0)
    return (
      <p className="notice" data-testid="stats-empty">
        no results yet. finish a time or goal test on the{" "}
        <Link href="/">practice page</Link> and it shows up here
      </p>
    );
  return (
    <>
      <div className="filters" data-testid="filters">
        <Filter
          label="test"
          any="every test"
          options={options(records, (r) => ({
            value: testName(r.test),
            name: testName(r.test),
          }))}
          value={test}
          onChange={setTest}
        />
        <Filter
          label="skills"
          any="all skills"
          options={categories.map(({ id, name }) => ({ value: id, name }))}
          value={skills}
          onChange={setSkills}
        />
        <Filter
          label="hints"
          any="on or off"
          options={[
            { value: "on", name: "on" },
            { value: "off", name: "off" },
          ]}
          value={hints}
          onChange={setHints}
        />
      </div>
      {category && shown.length > 0 && (
        <p className="page-about" data-testid="stats-scope">
          only tasks that used {category.name} skills. a task that also used
          another group counts there too
        </p>
      )}
      {shown.length === 0 ? (
        <p className="notice" data-testid="stats-empty">
          no results match these filters
        </p>
      ) : (
        <Overview
          key={`${test}|${skills}|${hints}`}
          records={shown}
          category={category}
          presets={presets}
        />
      )}
    </>
  );
}
