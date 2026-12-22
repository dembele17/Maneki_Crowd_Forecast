import { db, audit, type Store } from "./db";
import { createSnapshot } from "./backup";
import { latestSunday, iso } from "../domain/time";
import type { Model } from "../domain/schema";
import { compute } from "./worker";
import { modelAtOrBefore } from "../domain/as-of";
const pending = new WeakMap<Store, Promise<void>>();
export function runMaintenance(
  now: Date | undefined = undefined,
  store: Store = db,
): Promise<void> {
  const existing = pending.get(store);
  if (existing) return existing;
  const currentTime = now ?? store.now();
  const task = (async () => {
    const settings = await store.settings.get("app");
    if (!settings) return;
    const due = latestSunday(currentTime);
    if (settings.lastMaintenance >= due) return;
    // Only records strictly before the due Sunday participate in this weekly run.
    const [all, pos, models] = await Promise.all([
      store.observations.toArray(),
      store.pos.toArray(),
      store.models.toArray(),
    ]);
    const current = modelAtOrBefore(models, settings.modelId, currentTime);
    if (!current) return;
    const cutoff = new Date(`${due}T00:00:00+09:00`).getTime();
    const result = await compute<Model>({
      type: "train",
      now: currentTime.toISOString(),
      mode: store.mode,
      observations: all.filter((o) => new Date(o.at).getTime() < cutoff),
      pos: pos.filter((p) => new Date(p.at).getTime() < cutoff),
      model: current,
      settings,
    });
    await store.transaction(
      "rw",
      [store.models, store.settings, store.audit],
      async () => {
        await store.models.add(result);
        if (result.accepted)
          await store.settings.update("app", { modelId: result.id });
        await audit(
          store,
          "models",
          result.id,
          "週次モデル比較",
          current.id,
          result,
        );
      },
    );
    await createSnapshot(store);
    // Mark complete only after a snapshot succeeds. Failures retry on the next activation.
    await store.settings.update("app", { lastMaintenance: due });
    await audit(store, "maintenance", due, "週次処理完了", null, {
      at: iso(currentTime),
    });
  })().finally(() => {
    pending.delete(store);
  });
  pending.set(store, task);
  return task;
}
