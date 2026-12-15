"use client";

import type { WorkerRequest, WorkerResponse } from "@/worker/protocol";

type Listener = (message: WorkerResponse) => void;

export interface TaskClient {
  send(request: WorkerRequest): void;
  /** Listens for responses; returns a function that stops listening. */
  listen(listener: Listener): () => void;
}

let client: TaskClient | null = null;
let nextSession = 1;

/** A fresh id for a test session. */
export function newSessionId(): number {
  return nextSession++;
}

/** The task worker, started on first use and kept for the page's life. */
export function taskClient(): TaskClient {
  if (client) return client;
  const worker = new Worker(
    new URL("../worker/tasks.worker.ts", import.meta.url),
    { type: "module" },
  );
  const listeners = new Set<Listener>();
  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    for (const listener of listeners) listener(event.data);
  };
  client = {
    send: (request) => worker.postMessage(request),
    listen: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return client;
}
