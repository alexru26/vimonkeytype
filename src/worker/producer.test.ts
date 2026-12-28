import { describe, expect, it } from "vitest";
import { EVERY_SOURCE } from "@/content/sources";
import type { GroupId } from "@/skills/catalog";
import type { WorkerResponse } from "./protocol";
import { SPARE_TASKS, TaskProducer } from "./producer";

function harness() {
  const posted: WorkerResponse[] = [];
  const queue: (() => void)[] = [];
  const producer = new TaskProducer(
    (m) => posted.push(m),
    (work) => queue.push(work),
  );
  const drain = (): void => {
    while (queue.length > 0) queue.shift()?.();
  };
  return { producer, posted, queue, drain };
}

/** Generating tasks for several sessions takes seconds on a busy machine. */
const SLOW = { timeout: 120_000 };

describe("TaskProducer", () => {
  it("makes the requested tasks one turn at a time, then more on request", () => {
    const { producer, posted, queue, drain } = harness();
    producer.handle({
      type: "start",
      flavor: "neovim",
      texts: EVERY_SOURCE,
      session: 1,
      groups: ["basic-movement"],
      seed: 1,
      count: 2,
      document: false,
    });
    expect(posted).toHaveLength(0);
    queue.shift()?.();
    expect(posted).toHaveLength(1);
    drain();
    expect(posted).toHaveLength(2);
    producer.handle({ type: "more", session: 1, count: 1 });
    drain();
    expect(posted.map((m) => m.type)).toEqual(["tasks", "tasks", "tasks"]);
  });

  it("drops the old session when a new one starts", () => {
    const { producer, posted, drain } = harness();
    const start = (session: number) =>
      producer.handle({
        type: "start",
        flavor: "neovim",
        texts: EVERY_SOURCE,
        session,
        groups: ["basic-movement"],
        seed: session,
        count: 3,
        document: false,
      });
    start(1);
    start(2);
    producer.handle({ type: "more", session: 1, count: 5 });
    drain();
    expect(posted.every((m) => m.session === 2)).toBe(true);
    expect(posted).toHaveLength(3);
  });

  it("makes a document in one message", () => {
    const { producer, posted, drain } = harness();
    producer.handle({
      type: "start",
      flavor: "neovim",
      texts: EVERY_SOURCE,
      session: 4,
      groups: ["word-motions"],
      seed: 3,
      count: 10,
      document: true,
    });
    drain();
    expect(posted).toHaveLength(1);
    const [message] = posted;
    expect(message?.type === "tasks" && message.tasks.length).toBe(10);
  });

  it(
    "prepares the next test while idle, so a restart starts at once",
    SLOW,
    () => {
      const { producer, posted, queue, drain } = harness();
      const start = (session: number, groups: GroupId[]) =>
        producer.handle({
          type: "start",
          flavor: "neovim",
          texts: EVERY_SOURCE,
          session,
          groups,
          seed: session,
          count: 3,
          document: false,
        });
      start(1, ["basic-movement", "word-motions"]);
      drain();
      expect(posted.filter((m) => m.session === 1)).toHaveLength(3);

      // Same skills, in any order: the spare opening goes out right away.
      start(2, ["word-motions", "basic-movement"]);
      expect(queue.length).toBeGreaterThan(0);
      const opening = posted.filter((m) => m.session === 2);
      expect(opening).toHaveLength(1);
      expect(opening[0]?.type === "tasks" && opening[0].tasks).toHaveLength(
        SPARE_TASKS,
      );
      drain();
      const tasks = posted
        .filter((m) => m.session === 2)
        .flatMap((m) => (m.type === "tasks" ? m.tasks : []));
      expect(tasks).toHaveLength(3);

      // Other skills wait for their own tasks.
      start(3, ["find-in-line"]);
      expect(posted.filter((m) => m.session === 3)).toHaveLength(0);
      drain();
      expect(posted.filter((m) => m.session === 3)).toHaveLength(3);
    },
  );

  it("solves a task again before making more", () => {
    const { producer, posted, queue, drain } = harness();
    producer.handle({
      type: "start",
      flavor: "neovim",
      texts: EVERY_SOURCE,
      session: 6,
      groups: ["basic-movement", "word-motions"],
      seed: 2,
      count: 1,
      document: false,
    });
    drain();
    const [first] = posted;
    const task = first?.type === "tasks" ? first.tasks[0] : undefined;
    expect(task).toBeDefined();
    if (!task) return;
    producer.handle({ type: "more", session: 6, count: 1 });
    const from = { line: task.start.line, col: 0, topline: 0 };
    producer.handle({ type: "resolve", session: 6, index: 0, task, from });
    queue.shift()?.();
    const answer = posted[1];
    expect(answer).toMatchObject({ type: "resolved", index: 0, from });
    if (answer?.type !== "resolved") return;
    expect(answer.result?.optimal).toBeGreaterThanOrEqual(0);
    // Answers for an old session are not sent.
    producer.handle({ type: "resolve", session: 5, index: 0, task, from });
    drain();
    expect(posted.map((m) => m.type)).toEqual(["tasks", "resolved", "tasks"]);
  });

  it("reports that skills without their partners cannot make tasks", () => {
    const { producer, posted, drain } = harness();
    producer.handle({
      type: "start",
      flavor: "neovim",
      texts: EVERY_SOURCE,
      session: 7,
      groups: ["word-objects", "dot-repeat"],
      seed: 1,
      count: 2,
      document: false,
    });
    drain();
    expect(posted).toEqual([
      expect.objectContaining({ type: "error", session: 7, noTask: true }),
    ]);
  });

  it("reports that an empty selection cannot make tasks", () => {
    const { producer, posted, drain } = harness();
    producer.handle({
      type: "start",
      flavor: "neovim",
      texts: EVERY_SOURCE,
      session: 5,
      groups: [],
      seed: 1,
      count: 2,
      document: false,
    });
    drain();
    expect(posted).toEqual([
      expect.objectContaining({ type: "error", session: 5, noTask: true }),
    ]);
  });
});
