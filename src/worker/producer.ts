/**
 * Makes tasks for one session at a time, one per scheduled turn, so a new
 * request is never stuck behind a long queue of old work.
 */
import {
  MovementTaskStream,
  NoTaskError,
  movementDocument,
} from "@/tasks/movement";
import { seededRandom } from "@/tasks/random";
import type { WorkerRequest, WorkerResponse } from "./protocol";

export class TaskProducer {
  private session = -1;
  private stream: MovementTaskStream | null = null;
  private wanted = 0;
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
    this.session = request.session;
    this.stream = null;
    this.wanted = 0;
    const session = request.session;
    try {
      const random = seededRandom(request.seed);
      if (request.document) {
        // A document is made whole, since all its targets show at once.
        this.schedule(() => {
          if (this.session !== session) return;
          this.guard(session, () => {
            const tasks = movementDocument(
              request.groups,
              request.count,
              random,
            );
            this.post({ type: "tasks", session, tasks });
          });
        });
        return;
      }
      this.stream = new MovementTaskStream(request.groups, random);
      this.wanted = request.count;
      this.kick();
    } catch (error) {
      this.fail(session, error);
    }
  }

  private kick(): void {
    if (this.scheduled || this.wanted <= 0 || !this.stream) return;
    this.scheduled = true;
    this.schedule(() => {
      this.scheduled = false;
      const stream = this.stream;
      if (!stream || this.wanted <= 0) return;
      const session = this.session;
      const ok = this.guard(session, () => {
        const task = stream.next();
        this.post({ type: "tasks", session, tasks: [task] });
      });
      if (!ok) {
        this.stream = null;
        return;
      }
      this.wanted--;
      this.kick();
    });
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
