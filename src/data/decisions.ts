import { db, audit, type Store } from "./db";
import {
  observationSchemaFor,
  extensionSchema,
  type Extension,
  type Observation,
  type Restriction,
} from "../domain/schema";
import { extensionGate } from "../domain/optimization";
import { iso, jst, uid } from "../domain/time";
import { aiAvailable, HOURS_MESSAGE } from "../domain/environment";
export async function saveRestrictions(rows: Restriction[], store: Store = db) {
  if (!aiAvailable(store.mode, store.now())) throw new Error(HOURS_MESSAGE);
  await store.transaction("rw", [store.restrictions, store.audit], async () => {
    for (const row of rows) {
      const old = await store.restrictions.get(row.id);
      const manual = old?.manual && new Date(old.expiresAt) > store.now();
      const next = manual
        ? { ...row, manual: true, final: old.final, reason: old.reason }
        : row;
      await store.restrictions.put(next);
      if (old?.ai !== next.ai || !old)
        await audit(store, "restrictions", row.id, "AI再計算", old, next);
    }
  });
}
export async function overrideRestriction(
  row: Restriction,
  final: number,
  reason: string,
  store: Store = db,
) {
  if (!aiAvailable(store.mode, store.now())) throw new Error(HOURS_MESSAGE);
  if (
    !Number.isInteger(final) ||
    final < -1 ||
    (final > 0 && (final < 60 || final % 30))
  )
    throw new Error("制限は60分以上・30分刻みで指定してください");
  await store.transaction("rw", [store.restrictions, store.audit], async () => {
    const old = await store.restrictions.get(row.id);
    const next = {
      ...row,
      final,
      manual: true,
      reason,
      updatedAt: iso(store.now()),
    };
    await store.restrictions.put(next);
    await audit(store, "restrictions", row.id, "スタッフ変更", old, next);
  });
}
export async function releaseRestriction(id: string, store: Store = db) {
  if (!aiAvailable(store.mode, store.now())) throw new Error(HOURS_MESSAGE);
  await store.transaction("rw", [store.restrictions, store.audit], async () => {
    const old = await store.restrictions.get(id);
    if (!old) return;
    const next = {
      ...old,
      final: old.ai,
      manual: false,
      reason: "手動変更を解除",
      updatedAt: iso(store.now()),
    };
    await store.restrictions.put(next);
    await audit(store, "restrictions", id, "手動変更解除", old, next);
  });
}
export async function confirmExtension(
  record: Extension,
  confirmed: Observation,
  store: Store = db,
  now = store.now(),
) {
  const parsed = extensionSchema.parse(record);
  const observation = observationSchemaFor(store.mode).parse(confirmed);
  const gate = extensionGate(
    { ...parsed.input, now: now.toISOString() },
    store.mode,
  );
  if (gate) throw new Error(gate);
  if (parsed.final % 30 || parsed.final > parsed.input.minutes)
    throw new Error("最終判断は希望時間以下・30分刻みで指定してください");
  if (
    parsed.input.vacant !== observation.vacant ||
    parsed.input.observedAt !== observation.at
  )
    throw new Error("確認した空室数と判断入力が一致しません");
  if (46 - observation.vacant < observation.departures)
    throw new Error("退室予定室数を再確認してください");
  await store.transaction(
    "rw",
    [store.observations, store.extensions, store.adjustments, store.audit],
    async () => {
      if (await store.extensions.get(parsed.id))
        throw new Error("この延長判断はすでに確定しています");
      const latest = await store.observations
        .orderBy("at")
        .filter(
          (o) =>
            store.mode !== "test" || new Date(o.at).getTime() <= now.getTime(),
        )
        .last();
      if (latest && latest.at > observation.at)
        throw new Error(
          "判定後に新しい実測が入力されました。現在の状況で再判定してください",
        );
      const existing = await store.observations.get(observation.id);
      if (
        existing &&
        (existing.vacant !== observation.vacant ||
          existing.departures !== observation.departures)
      )
        throw new Error("確認後に実測値が変更されました。再判定してください");
      if (!existing) {
        await store.observations.add(observation);
        await audit(
          store,
          "observations",
          observation.id,
          "延長時の空室確認",
          null,
          observation,
        );
      }
      const endTime = new Date(parsed.input.end).getTime();
      const observedTime = new Date(observation.at).getTime();
      const newEnd = new Date(endTime + parsed.final * 60000).toISOString();
      const wasWithin =
        endTime >= observedTime && endTime <= observedTime + 30 * 60000;
      const stillWithin =
        new Date(newEnd).getTime() <= observedTime + 30 * 60000;
      const mustCorrect =
        parsed.final > 0 &&
        parsed.included === "yes" &&
        wasWithin &&
        !stillWithin;
      if (parsed.included === "yes" && parsed.final > 0 && !wasWithin)
        throw new Error(
          "元の退室予定は「今後30分」の範囲外です。集計に含まれるか再確認してください",
        );
      if (mustCorrect) {
        if (observation.departures === 0)
          throw new Error(
            "退室予定0室からは減算できません。集計を確認してください",
          );
        const correction = {
          id: uid(),
          extensionId: parsed.id,
          observationId: observation.id,
          before: observation.departures,
          after: observation.departures - 1,
          oldEnd: parsed.input.end,
          newEnd,
          createdAt: iso(store.now()),
        };
        await store.adjustments.add(correction);
        await store.observations.update(observation.id, {
          departures: correction.after,
        });
        parsed.correctionId = correction.id;
        await audit(
          store,
          "adjustments",
          correction.id,
          "退室予定補正",
          observation,
          { ...observation, departures: correction.after },
        );
      }
      parsed.observationId = observation.id;
      await store.extensions.add(parsed);
      await audit(store, "extensions", parsed.id, "スタッフ確定", null, parsed);
    },
  );
  return store.observations.get(observation.id);
}
export const restrictionId = (at: string, plan: string, people: number) =>
  `${jst(at).date}-${jst(at).minute}-${plan}-${people}`;
