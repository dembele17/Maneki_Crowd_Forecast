import type { WorkerRequest } from "../workers/forecast.worker";
import type { Forecast, Model } from "../domain/schema";
import { uid } from "../domain/time";
let worker: Worker | null = null;
const requests = new Map<
  string,
  {
    resolve: (v: Forecast | Model) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();
export function compute<T extends Forecast | Model>(
  input: Omit<WorkerRequest, "id">,
): Promise<T> {
  if (!worker) {
    worker = new Worker(
      new URL("../workers/forecast.worker.ts", import.meta.url),
      { type: "module" },
    );
    worker.onmessage = (e) => {
      const pending = requests.get(e.data.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      requests.delete(e.data.id);
      if (e.data.error) pending.reject(new Error(e.data.error));
      else pending.resolve(e.data.result);
    };
    worker.onerror = () => {
      for (const p of requests.values()) {
        clearTimeout(p.timer);
        p.reject(new Error("端末内計算に失敗しました。再起動してください。"));
      }
      requests.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return new Promise<T>((resolve, reject) => {
    const id = uid();
    const timer = setTimeout(() => {
      requests.delete(id);
      reject(new Error("端末内計算がタイムアウトしました。"));
    }, 60000);
    requests.set(id, { resolve: (v) => resolve(v as T), reject, timer });
    worker!.postMessage({ ...input, id });
  });
}
