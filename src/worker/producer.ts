/**
 * Makes tasks for one session at a time, one per scheduled turn, so a new
 * request is never stuck behind a long queue of old work.
 *
 * The first task on a new text is the slow one: the solver starts cold, which
 * takes up to a second with every skill selected. So when the session has all
 * it asked for, the idle turns prepare the opening of the next test with the
 * same skills, and a restart can start at once.
 */
import type { GroupId } from "@/skills/catalog";
import {
  MovementTaskStream,
  NoTaskError,
  movementDocument,
  type MoveTask,
} from "@/tasks/movement";
import { seededRandom } from "@/tasks/random";
import type { WorkerRequest, WorkerResponse } from "./protocol";

/** Tasks the spare opening holds: enough to start without waiting. */
export const SPARE_TASKS = 2;

/** Mixed into a session's seed for its spare, so the two differ. */
const SPARE_SALT = 0x5bd1e995;

/** A stream made ahead of time for the next test with the same skills. */
interface Spare {
  readonly key: string;
  readonly stream: MovementTaskStream;
  readonly tasks: MoveTask[];
}

function groupsKey(groups: readonly GroupId[]): string {
  return [...groups].sort().join(",");
}

export class TaskProducer {
  private session = -1;
  private stream: MovementTaskStream | null = null;
  private wanted = 0;
  /** A document to make on the next turn, for the current session. */
  private document: (() => void) | null = null;
  /** The skills and seed the next spare is made from. */
  private spareFor: {
    readonly key: string;
    readonly groups: readonly GroupId[];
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
    const session = request.session;
    this.session = session;
    this.stream = null;
    this.wanted = 0;
    this.document = null;
    const key = groupsKey(request.groups);
    try {
      if (request.document) {
        // A document is made whole, since all its targets show at once.
        const random = seededRandom(request.seed);
        this.document = () =>
          this.guard(session, () => {
            const tasks = movementDocument(
              request.groups,
              request.count,
              random,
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
        this.stream = new MovementTaskStream(
          request.groups,
          seededRandom(request.seed),
        );
        this.wanted = request.count;
      }
      if (this.spare?.key !== key) this.spare = null;
      this.spareFor = { key, groups: request.groups, seed: request.seed };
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
    const busy = this.document !== null || (this.wanted > 0 && this.stream);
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
        stream: new MovementTaskStream(
          spareFor.groups,
          seededRandom((spareFor.seed ^ SPARE_SALT) >>> 0),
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
