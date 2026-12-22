import { it, expect, vi, afterEach } from "vitest";
import { Store } from "../src/data/db";
import { initialize } from "../src/data/rates";
import { runMaintenance } from "../src/data/maintenance";
import { train } from "../src/domain/forecast";
vi.mock("../src/data/worker", () => ({
  compute: vi.fn(async (input) =>
    train(
      input.observations,
      input.pos,
      input.model,
      input.settings,
      input.now ? new Date(input.now) : undefined,
    ),
  ),
}));
const store = new Store("test-maintenance");
afterEach(async () => {
  await Promise.all(store.tables.map((t) => t.clear()));
});
it("日曜以降の次回起動で1回だけ週次処理し最新モデルもバックアップ", async () => {
  await initialize(store);
  await runMaintenance(new Date("2026-11-01T00:01:00+09:00"), store);
  expect((await store.settings.get("app"))?.lastMaintenance).toBe("2026-11-01");
  expect(await store.snapshots.count()).toBe(1);
  expect(await store.models.count()).toBe(2);
  const snapshot = await store.snapshots.toCollection().first();
  expect(JSON.parse(snapshot!.payload).data.models).toHaveLength(2);
  await runMaintenance(new Date("2026-11-04T12:00:00+09:00"), store);
  expect(await store.snapshots.count()).toBe(1);
  expect(await store.models.count()).toBe(2);
});
it("土曜23:59の処理は翌日曜を先取りしない", async () => {
  await initialize(store);
  await runMaintenance(new Date("2026-10-31T23:59:00+09:00"), store);
  expect((await store.settings.get("app"))?.lastMaintenance).toBe("2026-10-25");
  await runMaintenance(new Date("2026-11-01T00:00:00+09:00"), store);
  expect((await store.settings.get("app"))?.lastMaintenance).toBe("2026-11-01");
  expect(await store.snapshots.count()).toBe(2);
});
it("本番とテストの週次学習を同時に実行しても状態を共有しない", async () => {
  const virtual = new Date("2026-11-08T00:01:00+09:00");
  const sandbox = new Store("test-maintenance-sandbox", {
    mode: "test",
    now: () => virtual,
  });
  await Promise.all([initialize(store), initialize(sandbox)]);
  await sandbox.settings.update("app", { lastMaintenance: "" });
  await Promise.all([
    runMaintenance(new Date("2026-11-01T00:01:00+09:00"), store),
    runMaintenance(undefined, sandbox),
  ]);
  expect((await store.settings.get("app"))?.lastMaintenance).toBe("2026-11-01");
  expect((await sandbox.settings.get("app"))?.lastMaintenance).toBe(
    "2026-11-08",
  );
  expect(await store.models.count()).toBe(2);
  expect(await sandbox.models.count()).toBe(2);
  expect(
    (await sandbox.models.toArray()).find((m) => m.kind === "ridge")?.createdAt,
  ).toBe(virtual.toISOString());
  sandbox.close();
  await sandbox.delete();
});
