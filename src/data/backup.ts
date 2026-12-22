import { z } from "zod";
import {
  observationSchemaFor,
  posSchemaFor,
  rateSchema,
  modelSchema,
  forecastSchema,
  restrictionSchema,
  extensionSchema,
  adjustmentSchema,
  auditSchema,
  settingsSchema,
  timestamp,
} from "../domain/schema";
import {
  db,
  audit,
  newestSnapshotFirst,
  type Store,
  type Snapshot,
} from "./db";
import type { RunMode } from "../domain/environment";
import { iso, uid } from "../domain/time";
import { migrateConfirmedRateRules } from "./rate-rule-migration";
const rows = <T extends z.ZodTypeAny>(schema: T) =>
  z
    .array(schema)
    .max(1000000)
    .superRefine((items, ctx) => {
      const ids = new Set<string>();
      for (const item of items) {
        if (ids.has(item.id))
          ctx.addIssue({ code: "custom", message: "重複IDがあります" });
        ids.add(item.id);
      }
    });
const dataSchemaFor = (mode: RunMode) =>
  z
    .object({
      observations: rows(observationSchemaFor(mode)),
      pos: rows(posSchemaFor(mode)),
      rates: rows(rateSchema),
      models: rows(modelSchema),
      forecasts: rows(forecastSchema),
      restrictions: rows(restrictionSchema),
      extensions: rows(extensionSchema),
      adjustments: rows(adjustmentSchema),
      audit: rows(auditSchema),
      settings: rows(settingsSchema),
    })
    .strict();
type BackupData = z.infer<ReturnType<typeof dataSchemaFor>>;
const envelopeSchemaFor = (mode: RunMode) =>
  z
    .object({
      format: z.literal("maneki-backup"),
      version: z.union([z.literal(1), z.literal(2)]),
      environment: z.enum(["production", "test"]).optional(),
      createdAt: timestamp,
      checksum: z.string().regex(/^[a-f0-9]{64}$/),
      data: dataSchemaFor(mode),
    })
    .strict()
    .refine(
      (v) =>
        v.version === 1
          ? v.environment === undefined || v.environment === "production"
          : v.environment !== undefined,
      "バックアップの環境情報が不正です",
    );
const tableNames = [
  "observations",
  "pos",
  "rates",
  "models",
  "forecasts",
  "restrictions",
  "extensions",
  "adjustments",
  "audit",
  "settings",
] as const;
async function digest(text: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export async function exportBackup(store: Store = db): Promise<string> {
  const data = (await store.transaction(
    "r",
    tableNames.map((name) => store.table(name)),
    async () =>
      Object.fromEntries(
        await Promise.all(
          tableNames.map(async (name) => [
            name,
            await store.table(name).toArray(),
          ]),
        ),
      ),
  )) as BackupData;
  return JSON.stringify({
    format: "maneki-backup",
    version: 2,
    environment: store.mode,
    createdAt: iso(store.now()),
    checksum: await digest(JSON.stringify({ environment: store.mode, data })),
    data,
  });
}
export async function validateBackup(payload: string, expectedMode?: RunMode) {
  if (new TextEncoder().encode(payload).length > 50 * 1024 * 1024)
    throw new Error("バックアップは50MB以下にしてください");
  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch {
    throw new Error("JSONファイルを読み込めません");
  }
  const mode =
    (raw as { environment?: unknown })?.environment === "test"
      ? "test"
      : "production";
  const envelope = envelopeSchemaFor(mode).parse(raw);
  if (expectedMode && mode !== expectedMode)
    throw new Error("本番用とテスト用のバックアップは相互に復元できません");
  const rawData = (raw as { data: unknown }).data;
  if (
    (await digest(
      JSON.stringify(
        envelope.version === 1 ? rawData : { environment: mode, data: rawData },
      ),
    )) !== envelope.checksum
  )
    throw new Error(
      "整合性チェックに失敗しました。ファイルが変更・破損しています",
    );
  const data = envelope.data;
  if (data.settings.length !== 1) throw new Error("アプリ設定が不正です");
  const current = data.models.find((m) => m.id === data.settings[0].modelId);
  if (!current?.accepted) throw new Error("有効な学習モデルがありません");
  if (
    data.models.some(
      (m) =>
        m.kind === "ridge" &&
        (m.accepted
          ? m.weights.length !== 11
          : m.weights.length !== 0 && m.weights.length !== 11),
    )
  )
    throw new Error("モデル形式が不正です");
  for (const r of data.rates)
    if (
      data.rates.some(
        (other) =>
          other.id !== r.id &&
          other.plan === r.plan &&
          other.from <= r.to &&
          other.to >= r.from,
      )
    )
      throw new Error("料金の有効期間が重複しています");
  if (
    new Set(data.adjustments.map((a) => a.extensionId)).size !==
    data.adjustments.length
  )
    throw new Error("退室予定の二重補正が含まれています");
  return envelope;
}
export async function createSnapshot(store: Store = db): Promise<Snapshot> {
  const snapshot: Snapshot = {
    id: uid(),
    createdAt: iso(store.now()),
    payload: await exportBackup(store),
    externalAt: null,
  };
  await store.transaction("rw", store.snapshots, async () => {
    const existing = await store.snapshots.toArray();
    snapshot.sequence =
      1 + Math.max(0, ...existing.map((s) => s.sequence ?? 0));
    await store.snapshots.add(snapshot);
    const all = [...existing, snapshot].sort(newestSnapshotFirst);
    for (const item of all.slice(5)) await store.snapshots.delete(item.id);
  });
  return snapshot;
}
export async function confirmExternalBackup(
  snapshotId: string,
  store: Store = db,
) {
  await store.transaction(
    "rw",
    [store.snapshots, store.settings, store.audit],
    async () => {
      const snapshot = await store.snapshots.get(snapshotId);
      if (!snapshot) throw new Error("保存対象のスナップショットがありません");
      const at = iso(store.now());
      await store.snapshots.update(snapshotId, { externalAt: at });
      await store.settings.update("app", { lastExternalBackup: at });
      await audit(
        store,
        "snapshots",
        snapshotId,
        "外部保存をスタッフが確認",
        snapshot.externalAt,
        at,
      );
    },
  );
}
export async function restoreBackup(payload: string, store: Store = db) {
  const envelope = await validateBackup(payload, store.mode);
  const safety = await createSnapshot(store); // A failed validation never touches the live DB.
  await store.transaction(
    "rw",
    tableNames.map((name) => store.table(name)),
    async () => {
      const currentAudit = await store.audit.toArray();
      for (const name of tableNames) {
        await store.table(name).clear();
        await store.table(name).bulkAdd(envelope.data[name]);
      }
      const importedIds = new Set(envelope.data.audit.map((a) => a.id));
      await store.audit.bulkAdd(
        currentAudit.filter((a) => !importedIds.has(a.id)),
      );
      await migrateConfirmedRateRules(store);
      await audit(
        store,
        "backup",
        safety.id,
        "復元",
        { safetySnapshot: safety.id },
        { sourceDate: envelope.createdAt },
      );
    },
  );
  return safety.id;
}
export function downloadFile(
  name: string,
  text: string,
  mime = "application/json",
) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
