import { audit, db, type Store } from "./db";
import { rateSchema } from "../domain/schema";
import {
  applyConfirmedRateRules,
  RATE_CLARIFICATION_VERSION,
} from "../domain/confirmed-rate-rules";

export async function migrateConfirmedRateRules(store: Store = db) {
  return store.transaction("rw", [store.rates, store.audit], async () => {
    let changes = 0;
    for (const before of await store.rates.toArray()) {
      if (
        !["free", "mafu"].includes(before.plan) ||
        before.clarificationVersion === RATE_CLARIFICATION_VERSION
      )
        continue;
      const after = applyConfirmedRateRules(rateSchema.parse(before));
      await store.rates.put(after);
      await audit(
        store,
        "rates",
        before.id,
        "店舗確認済み料金規則を反映",
        before,
        after,
      );
      changes++;
    }
    return changes;
  });
}
