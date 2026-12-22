import { useEffect, useState } from "react";
import { liveQuery } from "dexie";
import {
  defaultSettings,
  newestSnapshotFirst,
  type Snapshot,
  type Store,
} from "./db";
import { initialize } from "./rates";
import { runMaintenance } from "./maintenance";
import type {
  Observation,
  Pos,
  Rate,
  Model,
  Forecast,
  Restriction,
  Extension,
  Audit,
  Settings,
  Adjustment,
} from "../domain/schema";
export interface AppData {
  observations: Observation[];
  pos: Pos[];
  rates: Rate[];
  models: Model[];
  forecasts: Forecast[];
  restrictions: Restriction[];
  extensions: Extension[];
  audit: Audit[];
  settings: Settings;
  snapshots: Snapshot[];
  adjustments: Adjustment[];
}
const empty: AppData = {
  observations: [],
  pos: [],
  rates: [],
  models: [],
  forecasts: [],
  restrictions: [],
  extensions: [],
  audit: [],
  settings: defaultSettings,
  snapshots: [],
  adjustments: [],
};
export function useStore(db: Store) {
  const [data, setData] = useState<AppData>(empty),
    [error, setError] = useState(""),
    [ready, setReady] = useState(false),
    [maintenanceError, setMaintenanceError] = useState("");
  useEffect(() => {
    let alive = true;
    let subscription: { unsubscribe: () => void } | undefined;
    initialize(db)
      .then(() => {
        if (!alive) return;
        subscription = liveQuery(async () => {
          const [
            observations,
            pos,
            rates,
            models,
            forecasts,
            restrictions,
            extensions,
            audit,
            settings,
            snapshots,
            adjustments,
          ] = await Promise.all([
            db.observations.orderBy("at").toArray(),
            db.pos.orderBy("at").toArray(),
            db.rates.toArray(),
            db.models.orderBy("createdAt").toArray(),
            db.forecasts.orderBy("createdAt").toArray(),
            db.restrictions.toArray(),
            db.extensions.orderBy("createdAt").toArray(),
            db.audit.orderBy("at").reverse().toArray(),
            db.settings.get("app"),
            db.snapshots.orderBy("createdAt").reverse().toArray(),
            db.adjustments.toArray(),
          ]);
          if (!settings) throw new Error("アプリ設定が見つかりません");
          return {
            observations,
            pos,
            rates,
            models,
            forecasts,
            restrictions,
            extensions,
            audit,
            settings,
            snapshots: snapshots.sort(newestSnapshotFirst),
            adjustments,
          };
        }).subscribe({
          next: (value) => {
            if (!alive) return;
            setData(value);
            setReady(true);
          },
          error: (e) => {
            if (alive) setError(String(e));
          },
        });
        maintenance();
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      });
    function maintenance() {
      runMaintenance(db.now(), db)
        .then(() => {
          if (alive) setMaintenanceError("");
        })
        .catch((e) => {
          if (alive)
            setMaintenanceError(
              `週次処理は未完了です。次回起動時に再試行します：${e instanceof Error ? e.message : String(e)}`,
            );
        });
    }
    const resume = () => {
      if (document.visibilityState === "visible") maintenance();
    };
    document.addEventListener("visibilitychange", resume);
    const timer = setInterval(maintenance, 60000);
    return () => {
      alive = false;
      subscription?.unsubscribe();
      document.removeEventListener("visibilitychange", resume);
      clearInterval(timer);
    };
  }, [db]);
  return { data, error, ready, maintenanceError };
}
