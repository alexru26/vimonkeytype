/** Messages between the page and the task worker. */
import type { GroupId } from "@/skills/catalog";
import type { MoveTask } from "@/tasks/movement";

export type WorkerRequest =
  /** Starts a new stream, replacing any other. */
  | {
      readonly type: "start";
      readonly session: number;
      readonly groups: readonly GroupId[];
      readonly seed: number;
      /** Tasks to make right away. */
      readonly count: number;
      /** Make one document of `count` tasks instead of a stream. */
      readonly document: boolean;
    }
  /** Asks the current stream for more tasks. */
  | { readonly type: "more"; readonly session: number; readonly count: number };

export type WorkerResponse =
  | {
      readonly type: "tasks";
      readonly session: number;
      readonly tasks: readonly MoveTask[];
    }
  | {
      readonly type: "error";
      readonly session: number;
      /** True when the skills cannot make tasks, rather than a crash. */
      readonly noTask: boolean;
      readonly message: string;
    };
