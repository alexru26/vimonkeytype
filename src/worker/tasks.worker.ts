/// <reference lib="webworker" />
/** The task worker: generates and solves tasks off the main thread. */
import type { WorkerRequest, WorkerResponse } from "./protocol";
import { TaskProducer } from "./producer";

const scope = self as unknown as DedicatedWorkerGlobalScope;

const producer = new TaskProducer(
  (message: WorkerResponse) => scope.postMessage(message),
  (work) => setTimeout(work, 0),
);

scope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  producer.handle(event.data);
};
