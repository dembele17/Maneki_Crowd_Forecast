import { it, expect } from "vitest";
import Dexie from "dexie";
import { Store } from "../src/data/db";
it("移行中に失敗しても既存レコードをロールバックして旧版で開ける", async () => {
  const name = "test-migration-protection";
  const original = new Store(name);
  await original.observations.add({
    id: "protected",
    at: "2026-10-31T03:00:00.000Z",
    vacant: 12,
    departures: 3,
    source: "manual",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  const schema = Object.fromEntries(
    original.tables.map((table) => [
      table.name,
      [
        table.schema.primKey.src,
        ...table.schema.indexes.map((i) => i.src),
      ].join(","),
    ]),
  );
  original.close();
  const upgrade = new Dexie(name);
  upgrade.version(1).stores(schema);
  upgrade
    .version(2)
    .stores({ observations: "id,at,source" })
    .upgrade(async (transaction) => {
      await transaction.table("observations").clear();
      throw new Error("移行を意図的に失敗させる");
    });
  await expect(upgrade.open()).rejects.toThrow("移行を意図的に失敗させる");
  upgrade.close();
  const recovered = new Store(name);
  expect((await recovered.observations.get("protected"))?.vacant).toBe(12);
  expect(await recovered.observations.count()).toBe(1);
  recovered.close();
  await recovered.delete();
});
