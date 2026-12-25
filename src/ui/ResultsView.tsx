import { group } from "@/skills/catalog";
import type { Results, Session } from "@/tasks/session";

function percent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

function seconds(ms: number): string {
  const s = ms / 1000;
  return `${s < 10 ? s.toFixed(1) : Math.round(s)}s`;
}

function testName(session: Session): string {
  const test = session.test;
  if (test.mode === "time") return `time ${test.seconds}`;
  if (test.mode === "goal") {
    return test.kind === "document"
      ? `document ${test.count}`
      : `goal ${test.count}`;
  }
  return "unlimited";
}

/** The scores of a finished test. */
export function ResultsView({
  session,
  results,
}: {
  session: Session;
  results: Results;
}) {
  return (
    <div className="results" data-testid="results">
      <div className="results-main">
        <div className="results-stat">
          <span className="results-label">tpm</span>
          <span className="results-big" data-testid="tpm">
            {Math.round(results.tasksPerMinute)}
          </span>
        </div>
        <div className="results-stat">
          <span className="results-label">efficiency</span>
          <span className="results-big" data-testid="efficiency">
            {percent(results.efficiency)}
          </span>
        </div>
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
          <dd>
            {results.keystrokes}/{results.optimal}
          </dd>
        </div>
        <div>
          <dt>mistakes</dt>
          <dd>{results.mistakes}</dd>
        </div>
      </dl>
      {results.byGroup.length > 0 && (
        <table className="results-groups">
          <thead>
            <tr>
              <th>skill</th>
              <th>tasks</th>
              <th>efficiency</th>
              <th>per task</th>
            </tr>
          </thead>
          <tbody>
            {results.byGroup.map((g) => (
              <tr key={g.group}>
                <td>{group(g.group).name}</td>
                <td>{g.tasks}</td>
                <td>{percent(g.efficiency)}</td>
                <td>{seconds(g.msPerTask)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="results-config">
        {testName(session)} · {session.flavor} · hints{" "}
        {session.hints ? "on" : "off"}
      </p>
    </div>
  );
}
