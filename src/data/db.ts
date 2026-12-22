import Dexie, { type Table } from "dexie";
import type {
  Observation,
  Pos,
  Rate,
  Model,
  Forecast,
  Restriction,
  Extension,
  Adjustment,
  Audit,
  Settings,
} from "../domain/schema";
import { observationSchemaFor, posSchemaFor } from "../domain/schema";
import {
  PRODUCTION_DB_NAME,
  TEST_DB_NAME,
  type RunMode,
} from "../domain/environment";
import { iso, uid, jst } from "../domain/time";
import rateSource from "../domain/rate-source.json";
export interface Snapshot {
  id: string;
  createdAt: string;
  payload: string;
  externalAt: string | null;
  sequence?: number;
}
export const newestSnapshotFirst = (a: Snapshot, b: Snapshot) =>
  (b.sequence ?? 0) - (a.sequence ?? 0) ||
  b.createdAt.localeCompare(a.createdAt);
export class Store extends Dexie {
  readonly mode: RunMode;
  readonly now: () => Date;
  observations!: Table<Observation, string>;
  pos!: Table<Pos, string>;
  rates!: Table<Rate, string>;
  models!: Table<Model, string>;
  forecasts!: Table<Forecast, string>;
  restrictions!: Table<Restriction, string>;
  extensions!: Table<Extension, string>;
  adjustments!: Table<Adjustment, string>;
  audit!: Table<Audit, string>;
  settings!: Table<Settings, string>;
  snapshots!: Table<Snapshot, string>;
  constructor(
    name = PRODUCTION_DB_NAME,
    options: { mode?: RunMode; now?: () => Date } = {},
  ) {
    super(name);
    this.mode = options.mode ?? "production";
    this.now = options.now ?? (() => new Date());
    if (
      (this.mode === "test" && name === PRODUCTION_DB_NAME) ||
      (this.mode === "production" && name === TEST_DB_NAME)
    )
      throw new Error("本番用・テスト用の保存先が一致しません");
    // Additive migrations only. Never delete/recreate a database following an open failure.
    this.version(1).stores({
      observations: "id,at",
      pos: "id,at",
      rates: "id,plan",
      models: "id,createdAt",
      forecasts: "id,createdAt,observationId",
      restrictions: "id,date",
      extensions: "id,createdAt",
      adjustments: "id,&extensionId",
      audit: "id,at,entity",
      settings: "id",
      snapshots: "id,createdAt",
    });
  }
}
export const db = new Store();
export const defaultSettings: Settings = {
  id: "app",
  demandPerSlot: 4,
  averagePeople: 2,
  averageStay: 120,
  departureProbability: 0.7,
  modelId: "prior-v1",
  lastMaintenance: "",
  lastExternalBackup: "",
  drinks: rateSource.drinks,
};
export async function audit(
  store: Store,
  entity: string,
  entityId: string,
  action: string,
  before: unknown,
  after: unknown,
) {
  await store.audit.add({
    id: uid(),
    at: iso(store.now()),
    entity,
    entityId,
    action,
    before: before ?? null,
    after: after ?? null,
  });
}
export async function saveObservation(input: Observation, store = db) {
  const value = observationSchemaFor(store.mode).parse(input);
  await store.transaction("rw", [store.observations, store.audit], async () => {
    const previous = await store.observations.get(value.id);
    const duplicate = await store.observations
      .where("at")
      .equals(value.at)
      .first();
    if (duplicate && duplicate.id !== value.id)
      throw new Error(
        "同じ対象時刻の記録があります。履歴から修正してください。",
      );
    await store.observations.put({
      ...value,
      createdAt: previous?.createdAt ?? value.createdAt,
      updatedAt: iso(store.now()),
    });
    await audit(
      store,
      "observations",
      value.id,
      previous ? "修正" : "入力",
      previous,
      value,
    );
  });
}
export async function deleteObservation(id: string, store = db) {
  await store.transaction("rw", [store.observations, store.audit], async () => {
    const before = await store.observations.get(id);
    if (!before) return;
    await audit(store, "observations", id, "削除", before, null);
    await store.observations.delete(id);
  });
}
export async function savePos(input: Pos, store = db) {
  const value = posSchemaFor(store.mode).parse(input);
  await store.transaction("rw", [store.pos, store.audit], async () => {
    const previous = await store.pos.get(value.id);
    const rows = (await store.pos.toArray())
      .filter((v) => v.id !== value.id && jst(v.at).date === jst(value.at).date)
      .sort((a, b) => a.at.localeCompare(b.at));
    const prior = rows.filter((v) => v.at < value.at).at(-1);
    const next = rows.find((v) => v.at > value.at);
    if (prior && value.total < prior.total && !value.reset)
      throw new Error(
        "累計額が減少しています。「累計リセット」を確認してください。",
      );
    if (next && next.total < value.total && !next.reset)
      throw new Error(
        "後続記録との累計が逆転します。後続記録のリセットを先に確認してください。",
      );
    if (rows.some((v) => v.at === value.at))
      throw new Error("同じ時刻のPOS記録があります。");
    await store.pos.put({
      ...value,
      createdAt: previous?.createdAt ?? value.createdAt,
      updatedAt: iso(store.now()),
    });
    await audit(
      store,
      "pos",
      value.id,
      previous ? "修正" : "入力",
      previous,
      value,
    );
  });
}
export function posIncrements(rows: Pos[]) {
  const sorted = [...rows].sort((a, b) => a.at.localeCompare(b.at));
  return sorted.map((r, i) => ({
    at: r.at,
    amount:
      i === 0 || r.reset || jst(r.at).date !== jst(sorted[i - 1].at).date
        ? null
        : r.total >= sorted[i - 1].total
          ? r.total - sorted[i - 1].total
          : null,
    reset: r.reset,
  }));
}
