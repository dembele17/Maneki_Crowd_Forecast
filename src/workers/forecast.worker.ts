/// <reference lib="webworker" />
import { forecast, train } from "../domain/forecast";
import type { Observation, Pos, Model, Settings } from "../domain/schema";
export interface WorkerRequest {
  id: string;
  now?: string;
  mode?: import("../domain/environment").RunMode;
  type: "forecast" | "train";
  observations: Observation[];
  pos: Pos[];
  model: Model;
  settings: Settings;
  origin?: Observation;
}
self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const r = event.data;
  try {
    const result =
      r.type === "train"
        ? train(
            r.observations,
            r.pos,
            r.model,
            r.settings,
            r.now ? new Date(r.now) : undefined,
          )
        : forecast(
            r.origin!,
            r.observations,
            r.pos,
            r.model,
            r.settings,
            r.now ? new Date(r.now) : undefined,
          );
    self.postMessage({ id: r.id, result });
  } catch (e) {
    self.postMessage({
      id: r.id,
      error: e instanceof Error ? e.message : String(e),
    });
  }
};
