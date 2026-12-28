/**
 * Makes tasks for one session at a time, one per scheduled turn, so a new
 * request is never stuck behind a long queue of old work.
 *
 * Tasks on a new text are the slow ones: the solvers start cold, which takes
 * a second or more with many skills selected. So when the session has all it
 * asked for, the idle turns prepare the opening of the next test with the
 * same skills and texts, and a restart can start at once.
 *
 * Solving a task again, for a cursor that ended somewhere unplanned, comes
 * first: the person is looking at that task.
 */
import type { TextChoice } from "@/content/sources";
import type { GroupId } from "@/skills/catalog";
import { seededRandom } from "@/tasks/random";
import { TaskStream, resolveTask, taskDocument } from "@/tasks/stream";
import { NoTaskError, type Task } from "@/tasks/task";
import type { Flavor } from "@/vim";
import type { WorkerRequest, WorkerResponse } from "./protocol";

/** Tasks the spare opening holds: enough to start without waiting. */
export const SPARE_TASKS = 2;

/** Mixed into a session's seed for its spare, so the two differ. */
const SPARE_SALT = 0x5bd1e995;

/** A stream made ahead for the next test with the same skills and texts. */
interface Spare {
  readonly key: string;
  readonly stream: TaskStream;
  readonly tasks: Task[];
}

/** What tells the streams of two tests apart, but for their seeds. */
function streamKey(
  groups: readonly GroupId[],
  flavor: Flavor,
  texts: TextChoice,
): string {
  return JSON.stringify([flavor, [...groups].sort(), texts]);
}

export class TaskProducer {
  private session = -1;
  private groups: readonly GroupId[] = [];
  private flavor: Flavor = "neovim";
  private stream: TaskStream | null = null;
  /** Tasks to solve again, for the current session. */
  private resolves: Extract<WorkerRequest, { type: "resolve" }>[] = [];
  private wanted = 0;
  /** A document to make on the next turn, for the current session. */
  private document: (() => void) | null = null;
  /** The skills, flavor, texts and seed the next spare is made from. */
  private spareFor: {
    readonly key: string;
    readonly groups: readonly GroupId[];
    readonly flavor: Flavor;
    readonly texts: TextChoice;
    readonly seed: number;
  } | null = null;
  private spare: Spare | null = null;
  private scheduled = false;

  constructor(
    private readonly post: (message: WorkerResponse) => void,
    /** Runs `work` on a later turn, such as with `setTimeout(work, 0)`. */
    private readonly schedule: (work: () => void) => void,
  ) {}

  handle(request: WorkerRequest): void {
    if (request.type === "more") {
      if (request.session !== this.session) return;
      this.wanted += request.count;
      this.kick();
      return;
    }
    if (request.type === "resolve") {
      if (request.session !== this.session) return;
      this.resolves.push(request);
      this.kick();
      return;
    }
    const session = request.session;
    this.session = session;
    this.groups = request.groups;
    this.flavor = request.flavor;
    this.resolves = [];
    this.stream = null;
    this.wanted = 0;
    this.document = null;
    const { flavor, texts } = request;
    const key = streamKey(request.groups, flavor, texts);
    try {
      if (request.document) {
        // A document is made whole, since all its targets show at once.
        const random = seededRandom(request.seed);
        this.document = () =>
          this.guard(session, () => {
            const tasks = taskDocument(
              request.groups,
              request.count,
              random,
              flavor,
              texts,
            );
            this.post({ type: "tasks", session, tasks });
          });
      } else if (this.spare?.key === key) {
        const { stream, tasks } = this.spare;
        this.spare = null;
        this.stream = stream;
        this.wanted = Math.max(0, request.count - tasks.length);
        if (tasks.length > 0) this.post({ type: "tasks", session, tasks });
      } else {
        this.stream = new TaskStream(
          request.groups,
          seededRandom(request.seed),
          flavor,
          texts,
        );
        this.wanted = request.count;
      }
      if (this.spare?.key !== key) this.spare = null;
      this.spareFor = {
        key,
        groups: request.groups,
        flavor,
        texts,
        seed: request.seed,
      };
    } catch (error) {
      this.spare = null;
      this.spareFor = null;
      this.fail(session, error);
    }
    this.kick();
  }

  private spareWanted(): boolean {
    return (
      this.spareFor !== null &&
      (this.spare === null || this.spare.tasks.length < SPARE_TASKS)
    );
  }

  private kick(): void {
    if (this.scheduled) return;
    const busy =
      this.resolves.length > 0 ||
      this.document !== null ||
      (this.wanted > 0 && this.stream);
    if (!busy && !this.spareWanted()) return;
    this.scheduled = true;
    this.schedule(() => {
      this.scheduled = false;
      this.work();
      this.kick();
    });
  }

  /** One unit of work: the session's own first, then the spare. */
  private work(): void {
    const resolve = this.resolves.shift();
    if (resolve) {
      const { session, index, task, from } = resolve;
      this.guard(session, () => {
        const result = resolveTask(this.groups, task, from, this.flavor);
        this.post({ type: "resolved", session, index, from, result });
      });
      return;
    }
    if (this.document) {
      const make = this.document;
      this.document = null;
      make();
      return;
    }
    const stream = this.stream;
    if (stream && this.wanted > 0) {
      const session = this.session;
      const ok = this.guard(session, () => {
        const task = stream.next();
        this.post({ type: "tasks", session, tasks: [task] });
      });
      if (ok) this.wanted--;
      else this.stream = null;
      return;
    }
    const spareFor = this.spareFor;
    if (!spareFor || !this.spareWanted()) return;
    try {
      this.spare ??= {
        key: spareFor.key,
        stream: new TaskStream(
          spareFor.groups,
          seededRandom((spareFor.seed ^ SPARE_SALT) >>> 0),
          spareFor.flavor,
          spareFor.texts,
        ),
        tasks: [],
      };
      this.spare.tasks.push(this.spare.stream.next());
    } catch {
      // The session itself reports why these skills cannot make tasks.
      this.spare = null;
      this.spareFor = null;
    }
  }

  private guard(session: number, work: () => void): boolean {
    try {
      work();
      return true;
    } catch (error) {
      this.fail(session, error);
      return false;
    }
  }

  private fail(session: number, error: unknown): void {
    this.post({
      type: "error",
      session,
      noTask: error instanceof NoTaskError,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
