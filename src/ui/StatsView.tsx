"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { group, type GroupId } from "@/skills/catalog";
import { skillNames, skillsLabel, type Preset } from "@/skills/presets";
import { personalBests, skillsKey } from "@/stats/bests";
import { skillTrends, type SkillTrend } from "@/stats/progress";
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
const BESTS_SHOWN = 10;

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

/**
 * The skill selections in `records`. Different ones of the same name also
 * name the skills that not all of those have.
 */
function skillOptions(
  records: readonly ResultRecord[],
  presets: readonly Preset[],
  unavailable: ReadonlySet<GroupId>,
): Option[] {
  const skills = new Map(
    records.map(({ groups, flavor }) => [
      skillsKey(groups, flavor),
      skillNames(groups, flavor),
    ]),
  );
  const all = options(records, ({ groups, flavor }) => ({
    value: skillsKey(groups, flavor),
    name: skillsLabel(groups, flavor, presets, unavailable),
  }));
  return all.map(({ value, name }) => {
    const alike = all.filter((o) => o.name === name);
    const own = (skills.get(value) ?? []).filter(
      (skill) => !alike.every((o) => skills.get(o.value)?.includes(skill)),
    );
    return {
      value,
      name: own.length > 0 ? `${name} with ${own.join(", ")}` : name,
    };
  });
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

function Tile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Skills({
  record,
  presets,
}: {
  record: ResultRecord;
  presets: readonly Preset[];
}) {
  const { groups, flavor } = record;
  const unavailable = unavailableSkills(useShortcutCapture());
  return (
    <span title={skillNames(groups, flavor).join(", ")}>
      {skillsLabel(groups, flavor, presets, unavailable)}
    </span>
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

function TrendRow({ trend }: { trend: SkillTrend }) {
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

/** Everything about the tests `records` has, which are at least one. */
function Overview({
  records,
  presets,
}: {
  records: readonly ResultRecord[];
  presets: readonly Preset[];
}) {
  const [shown, setShown] = useState(PAGE);
  const [allBests, setAllBests] = useState(false);
  const newest = useMemo(() => [...records].reverse(), [records]);
  const bests = useMemo(() => personalBests(records), [records]);
  const trends = useMemo(() => skillTrends(records), [records]);
  const total = (of: (r: ResultRecord) => number): number =>
    records.reduce((n, r) => n + of(r), 0);
  const typed = total((r) => r.results.keystrokes);
  const line = (of: (r: ResultRecord) => number): ChartPoint[] =>
    records.map((r, i) => ({
      x: i,
      y: of(r),
      name: `${testName(r.test)}, ${moment(r.date)}`,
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
        <Tile label="practiced">
          {duration(total((r) => r.results.durationMs))}
        </Tile>
        <Tile label="best tpm">
          {speed(Math.max(...records.map((r) => r.results.tasksPerMinute)))}
        </Tile>
        <Tile label="efficiency">
          {percent(
            typed === 0
              ? 0
              : Math.min(1, total((r) => r.results.optimal) / typed),
          )}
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
        title="personal bests"
        about="the most tasks per minute with the same test, skills, editor and hints"
      >
        <div className="table-scroll">
          <table className="table" data-testid="bests">
            <thead>
              <tr>
                <th scope="col">test</th>
                <th scope="col">skills</th>
                <th scope="col">editor</th>
                <th scope="col">hints</th>
                <th scope="col">tpm</th>
                <th scope="col">efficiency</th>
                <th scope="col">of</th>
                <th scope="col">on</th>
              </tr>
            </thead>
            <tbody>
              {bests
                .slice(0, allBests ? undefined : BESTS_SHOWN)
                .map(({ key, record, tests }) => (
                  <tr key={key}>
                    <th scope="row">{testName(record.test)}</th>
                    <td>
                      <Skills record={record} presets={presets} />
                    </td>
                    <td>{record.flavor}</td>
                    <td>{record.hints ? "on" : "off"}</td>
                    <td className="cell-strong">
                      {speed(record.results.tasksPerMinute)}
                    </td>
                    <td>{percent(record.results.efficiency)}</td>
                    <td>{count(tests, "test")}</td>
                    <td>{day(record.date)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        {!allBests && bests.length > BESTS_SHOWN && (
          <button
            type="button"
            className="text-button"
            onClick={() => setAllBests(true)}
          >
            show all {bests.length}
          </button>
        )}
      </Section>

      <Section
        title="skills"
        about="your last tests with each skill, up to 10, against as many before"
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
              </tr>
            </thead>
            <tbody>
              {trends.map((trend) => (
                <TrendRow key={trend.group} trend={trend} />
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="history">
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
                <tr key={`${record.date} ${newest.length - i}`}>
                  <th scope="row">{moment(record.date)}</th>
                  <td>{testName(record.test)}</td>
                  <td>
                    <Skills record={record} presets={presets} />
                  </td>
                  <td>{record.flavor}</td>
                  <td>{record.hints ? "on" : "off"}</td>
                  <td className="cell-strong">
                    {speed(record.results.tasksPerMinute)}
                  </td>
                  <td>{percent(record.results.efficiency)}</td>
                  <td>{record.results.tasks}</td>
                  <td>{record.results.mistakes}</td>
                </tr>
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

/** The stats page: past tests, personal bests and how each skill goes. */
export function StatsView() {
  const presetList = usePresets();
  const unavailable = unavailableSkills(useShortcutCapture());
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
  const shown = useMemo(
    () =>
      all.filter(
        (r) =>
          (test === ANY || testName(r.test) === test) &&
          (skills === ANY || skillsKey(r.groups, r.flavor) === skills) &&
          (hints === ANY || r.hints === (hints === "on")),
      ),
    [all, test, skills, hints],
  );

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
          options={skillOptions(records, presets, unavailable)}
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
      {shown.length === 0 ? (
        <p className="notice" data-testid="stats-empty">
          no results match these filters
        </p>
      ) : (
        <Overview
          key={`${test}|${skills}|${hints}`}
          records={shown}
          presets={presets}
        />
      )}
    </>
  );
}
