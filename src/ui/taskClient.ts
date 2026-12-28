"use client";

import type { WorkerRequest, WorkerResponse } from "@/worker/protocol";

interface Listener {
  onMessage(message: WorkerResponse): void;
  /** The worker did not load, or broke. It answers nothing more. */
  onFail(): void;
}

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

/**
 * The task worker, started on first use and kept for the page's life. One
 * that failed is dropped, so the next use starts another.
 */
export function taskClient(): TaskClient {
  if (client) return client;
  const worker = new Worker(
    new URL("../worker/tasks.worker.ts", import.meta.url),
    { type: "module" },
  );
  const listeners = new Set<Listener>();
  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    for (const listener of listeners) listener.onMessage(event.data);
  };
  worker.onerror = (event) => {
    console.warn("The task worker failed", event.message);
    worker.terminate();
    client = null;
    for (const listener of listeners) listener.onFail();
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
