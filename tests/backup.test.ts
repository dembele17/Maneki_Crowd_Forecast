import { it, expect, afterEach } from "vitest";
import { Store, defaultSettings, saveObservation } from "../src/data/db";
import { initialize } from "../src/data/rates";
import {
  exportBackup,
  validateBackup,
  createSnapshot,
  restoreBackup,
  confirmExternalBackup,
} from "../src/data/backup";
const store = new Store("test-backup");
afterEach(async () => {
  await Promise.all(store.tables.map((t) => t.clear()));
});
it("料金・学習モデル・履歴・設定を新しいDBに復元", async () => {
  await initialize(store);
  await store.settings.update("app", { averagePeople: 3 });
  const payload = await exportBackup(store);
  const target = new Store("test-backup-new");
  await initialize(target);
  await restoreBackup(payload, target);
  expect((await target.settings.get("app"))?.averagePeople).toBe(3);
  expect(await target.rates.count()).toBe(7);
  expect(await target.models.count()).toBe(1);
  expect(
    (await target.audit.toArray()).filter((a) => a.action === "復元"),
  ).toHaveLength(1);
  expect(
    (await target.audit.toArray()).some(
      (a) => a.action === "初期料金Excel取込",
    ),
  ).toBe(true);
  target.close();
  await target.delete();
});
it("改ざん・未知のスキーマは復元前に拒否してデータ維持", async () => {
  await initialize(store);
  const payload = await exportBackup(store);
  const changed = JSON.parse(payload);
  changed.data.settings[0].averagePeople = 10;
  await expect(restoreBackup(JSON.stringify(changed), store)).rejects.toThrow(
    "整合性",
  );
  changed.version = 99;
  await expect(validateBackup(JSON.stringify(changed))).rejects.toThrow();
  expect((await store.settings.get("app"))?.averagePeople).toBe(
    defaultSettings.averagePeople,
  );
  expect(await store.snapshots.count()).toBe(0);
});
it("最新と過去4回を保持・外部保存は明示確認のみ", async () => {
  await initialize(store);
  let id = "";
  for (let i = 0; i < 7; i++) {
    id = (await createSnapshot(store)).id;
    await new Promise((r) => setTimeout(r, 3));
  }
  expect(await store.snapshots.count()).toBe(5);
  expect((await store.settings.get("app"))?.lastExternalBackup).toBe("");
  await confirmExternalBackup(id, store);
  expect((await store.snapshots.get(id))?.externalAt).not.toBeNull();
});
it("復元前の状態をスナップショットに退避・監査を保持", async () => {
  await initialize(store);
  const payload = await exportBackup(store);
  const now = new Date().toISOString();
  await saveObservation(
    {
      id: "o",
      at: "2026-10-31T12:00:00+09:00",
      vacant: 10,
      departures: 3,
      source: "manual",
      createdAt: now,
      updatedAt: now,
    },
    store,
  );
  const safetyId = await restoreBackup(payload, store);
  expect(await store.observations.count()).toBe(0);
  expect(
    (await validateBackup((await store.snapshots.get(safetyId))!.payload)).data
      .observations,
  ).toHaveLength(1);
  expect(
    (await store.audit.toArray()).some((a) => a.entity === "observations"),
  ).toBe(true);
});
