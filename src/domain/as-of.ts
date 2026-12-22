import type { Model } from "./schema";
import { jst } from "./time";

export function recordsAtOrBefore<T extends { at: string }>(
  records: T[],
  now: Date,
): T[] {
  const cutoff = now.getTime();
  return records.filter((record) => Date.parse(record.at) <= cutoff);
}

export function issuedAtOrBefore<T extends { createdAt: string }>(
  records: T[],
  now: Date,
): T[] {
  const cutoff = now.getTime();
  return records.filter((record) => Date.parse(record.createdAt) <= cutoff);
}

export function latestRecordAtOrBefore<T extends { at: string }>(
  records: T[],
  now: Date,
  date: string,
): T | undefined {
  return recordsAtOrBefore(records, now)
    .filter((record) => jst(record.at).date === date)
    .reduce<T | undefined>(
      (latest, record) =>
        !latest || Date.parse(record.at) > Date.parse(latest.at)
          ? record
          : latest,
      undefined,
    );
}

export function modelAvailableAt(model: Model, now: Date) {
  // A prior contains staff rules, not training observations; it is a safe fallback
  // even when the sandbox's creation date is later than the simulated clock.
  return (
    model.accepted &&
    (model.kind === "prior" ||
      (Date.parse(model.createdAt) <= now.getTime() &&
        model.trainedThrough <= jst(now).date))
  );
}

export function modelAtOrBefore(
  models: Model[],
  selectedId: string,
  now: Date,
): Model | undefined {
  const selected = models.find((model) => model.id === selectedId);
  if (selected && modelAvailableAt(selected, now)) return selected;
  const available = models.filter((model) => modelAvailableAt(model, now));
  const latest = (rows: Model[]) =>
    [...rows]
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .at(-1);
  return (
    latest(available.filter((model) => model.kind === "ridge")) ??
    latest(available.filter((model) => model.kind === "prior"))
  );
}
