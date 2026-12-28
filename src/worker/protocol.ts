/** Messages between the page and the task worker. */
import type { TextChoice } from "@/content/sources";
import type { GroupId } from "@/skills/catalog";
import type { Resolved } from "@/tasks/stream";
import type { Task, TaskStart } from "@/tasks/task";
import type { Flavor } from "@/vim";

export type WorkerRequest =
  /** Starts a new stream, replacing any other. */
  | {
      readonly type: "start";
      readonly session: number;
      readonly groups: readonly GroupId[];
      readonly flavor: Flavor;
      /** The texts to make tasks on. */
      readonly texts: TextChoice;
      readonly seed: number;
      /** Tasks to make right away. */
      readonly count: number;
      /** Make one document of `count` tasks instead of a stream. */
      readonly document: boolean;
    }
  /** Asks the current stream for more tasks. */
  | { readonly type: "more"; readonly session: number; readonly count: number }
  /** Solves a task again from another cursor. Comes before new tasks. */
  | {
      readonly type: "resolve";
      readonly session: number;
      readonly index: number;
      readonly task: Task;
      readonly from: TaskStart;
    };

export type WorkerResponse =
  | {
      readonly type: "tasks";
      readonly session: number;
      readonly tasks: readonly Task[];
    }
  | {
      readonly type: "resolved";
      readonly session: number;
      readonly index: number;
      readonly from: TaskStart;
      /** Null when no solution fits; the task keeps its old hint. */
      readonly result: Resolved | null;
    }
  | {
      readonly type: "error";
      readonly session: number;
      /** True when the skills cannot make tasks, rather than a crash. */
      readonly noTask: boolean;
      readonly message: string;
    };
