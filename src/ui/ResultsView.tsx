import { group } from "@/skills/catalog";
import { pace, type PacePoint } from "@/stats/progress";
import { testName, type ResultRecord } from "@/stats/record";
import type { Results, Session } from "@/tasks/session";
import { LineChart, type ChartPoint } from "./LineChart";
import { percent, seconds, speed } from "./format";

/** The best result before this one, or null when it is the first. */
export interface PreviousBest {
  readonly record: ResultRecord | null;
}

function bestNote(best: PreviousBest, results: Results): string {
  if (!best.record) return "first test with these settings";
  const before = best.record.results.tasksPerMinute;
  return results.tasksPerMinute > before
    ? `new best, up from ${speed(before)}`
    : `your best is ${speed(before)}`;
}

/** Fewer points than this make no line worth reading. */
const FEWEST_POINTS = 3;

/** The scores of a finished test. */
export function ResultsView({
  session,
  results,
  best,
}: {
  session: Session;
  results: Results;
  /** Null until the earlier results are read, or when they cannot be. */
  best: PreviousBest | null;
}) {
  const points = pace(session.records);
  const line = (of: (p: PacePoint) => number): ChartPoint[] =>
    points.map((p) => ({
      x: p.ms,
      y: of(p),
      name: `at ${seconds(p.ms)}`,
    }));
  const first = points[0];
  const last = points.at(-1);
  const ends = [seconds(first?.ms ?? 0), seconds(last?.ms ?? 0)] as const;
  const isBest =
    best?.record != null &&
    results.tasksPerMinute > best.record.results.tasksPerMinute;
  return (
    <div className="results" data-testid="results">
      <div className="results-top">
        <div className="results-main">
          <div className="results-stat">
            <span className="results-label">tpm</span>
            <span className="results-big" data-testid="tpm">
              {speed(results.tasksPerMinute)}
            </span>
          </div>
          <div className="results-stat">
            <span className="results-label">efficiency</span>
            <span className="results-big" data-testid="efficiency">
              {percent(results.efficiency)}
            </span>
          </div>
          <p className="results-best" data-testid="best" data-new={isBest}>
            {best && bestNote(best, results)}
          </p>
        </div>
        {points.length >= FEWEST_POINTS && (
          <div className="results-charts" data-testid="results-charts">
            <LineChart
              title="tasks per minute"
              points={line((p) => p.tasksPerMinute)}
              format={speed}
              height={92}
              ends={ends}
            />
            <LineChart
              title="efficiency"
              points={line((p) => p.efficiency)}
              format={percent}
              top={1}
              height={92}
              ends={ends}
            />
          </div>
        )}
      </div>
      <dl className="results-details">
        <div>
          <dt>tasks</dt>
          <dd data-testid="result-tasks">{results.tasks}</dd>
        </div>
        <div>
          <dt>time</dt>
          <dd>{seconds(results.durationMs)}</dd>
        </div>
        <div>
          <dt>per task</dt>
          <dd>{seconds(results.msPerTask)}</dd>
        </div>
        <div>
          <dt>keys</dt>
          <dd title="keys you pressed / the fewest it takes">
            {results.keystrokes}/{results.optimal}
          </dd>
        </div>
        <div>
          <dt>mistakes</dt>
          <dd>{results.mistakes}</dd>
        </div>
      </dl>
      {results.byGroup.length > 0 && (
        <div className="results-groups">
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
              {results.byGroup.map((g) => (
                <tr key={g.group}>
                  <th scope="row">{group(g.group).name}</th>
                  <td>{g.tasks}</td>
                  <td>{percent(g.efficiency)}</td>
                  <td>{seconds(g.msPerTask)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="results-config">
        {testName(session.test)} · {session.flavor} · hints{" "}
        {session.hints ? "on" : "off"}
      </p>
    </div>
  );
}
