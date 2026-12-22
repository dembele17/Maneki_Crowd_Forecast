import { z } from "zod";
import { inHours, jst } from "./time";
import type { RunMode } from "./environment";
const id = z.string().min(1);
export const timestamp = z
  .string()
  .datetime({ offset: true })
  .refine((v) => Number.isFinite(Date.parse(v)), "日時が不正です")
  .transform((v) => new Date(v).toISOString());
export const observationSchemaFor = (mode: RunMode = "production") =>
  z
    .object({
      id,
      at: timestamp,
      vacant: z.number().int().min(0).max(46),
      departures: z.number().int().min(0).max(46),
      source: z.enum(["manual", "extension"]),
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .superRefine((v, c) => {
      if (v.departures > 46 - v.vacant)
        c.addIssue({
          code: "custom",
          message: "退室予定は使用中室数以下にしてください",
          path: ["departures"],
        });
      if (mode !== "test" && !inHours(v.at))
        c.addIssue({
          code: "custom",
          message: "土曜日12:00〜23:00の記録のみ入力できます",
          path: ["at"],
        });
      if (
        v.source === "manual" &&
        (jst(v.at).minute % 30 ||
          new Date(v.at).getUTCSeconds() ||
          new Date(v.at).getUTCMilliseconds())
      )
        c.addIssue({
          code: "custom",
          message: "対象時刻は30分刻みで指定してください",
          path: ["at"],
        });
    });
export const observationSchema = observationSchemaFor();
export type Observation = z.infer<typeof observationSchema>;
export const posSchemaFor = (mode: RunMode = "production") =>
  z
    .object({
      id,
      at: timestamp,
      total: z.number().int().nonnegative(),
      reset: z.boolean(),
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .refine(
      (v) => mode === "test" || inHours(v.at),
      "POS入力は土曜日12:00〜23:00が対象です",
    );
export const posSchema = posSchemaFor();
export type Pos = z.infer<typeof posSchema>;
export const planIds = [
  "day",
  "pack",
  "night",
  "free",
  "late",
  "zero",
  "mafu",
  "morning",
] as const;
export type Plan = (typeof planIds)[number];
export const drinks = [
  "bar",
  "zeroBar",
  "premium",
  "standard",
  "lemon",
  "none",
] as const;
export type Drink = (typeof drinks)[number];
export const rateSchema = z
  .object({
    id,
    plan: z.enum(planIds),
    name: z.string().min(1),
    price: z.number().int().nonnegative(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    start: z.number().int().min(0).max(1439),
    end: z.number().int().min(0).max(1439),
    billingStart: z.number().int().min(0).max(1439),
    billingEnd: z.number().int().min(1).max(1440),
    crossing: z
      .enum(["unknown", "start", "higher", "prorate"])
      .default("unknown"),
    mode: z.enum(["per30", "flat"]),
    minPeople: z.number().int().positive(),
    maxMinutes: z.number().int().positive().nullable(),
    endMinute: z.number().int().min(0).max(2880).nullable(),
    confirmed: z.boolean(),
    note: z.string(),
    extension: z.enum(["regular", "unknown"]),
    extensionPer30: z.number().int().nonnegative().nullable(),
    allowedDrinks: z.array(z.enum(drinks)),
    specialDrinks: z.record(z.number().nonnegative()).nullable(),
    clarificationVersion: z.string().default(""),
  })
  .refine(
    (v) => v.from <= v.to && v.start <= v.end && v.billingStart < v.billingEnd,
    "有効期間・受付時間・課金時間帯を確認してください",
  );
export type Rate = z.infer<typeof rateSchema>;
export const drinkRateSchema = z.object({
  bar: z.number().int().nonnegative(),
  zeroBar: z.number().int().nonnegative(),
  premium: z.number().int().nonnegative(),
  standard: z.number().int().nonnegative(),
  lemon: z.number().int().nonnegative(),
  premiumFlat: z.number().int().nonnegative(),
  standardFlat: z.number().int().nonnegative(),
  lemonFlat: z.number().int().nonnegative(),
});
export type DrinkRates = z.infer<typeof drinkRateSchema>;
export const settingsSchema = z.object({
  id: z.literal("app"),
  demandPerSlot: z.number().min(0).max(46),
  averagePeople: z.number().min(1),
  averageStay: z.number().int().min(30).max(720),
  departureProbability: z.number().min(0).max(1),
  modelId: z.string(),
  lastMaintenance: z.string(),
  lastExternalBackup: z.string(),
  drinks: drinkRateSchema,
});
export type Settings = z.infer<typeof settingsSchema>;
export interface ForecastPoint {
  at: string;
  vacant: number;
  low: number;
  high: number;
  risk: number;
}
export const pointSchema = z
  .object({
    at: timestamp,
    vacant: z.number().min(0).max(46),
    low: z.number().min(0).max(46),
    high: z.number().min(0).max(46),
    risk: z.number().min(0).max(1),
  })
  .refine((v) => v.low <= v.vacant && v.vacant <= v.high);
export const modelSchema = z.object({
  id,
  createdAt: timestamp,
  kind: z.enum(["prior", "ridge"]),
  weights: z.array(z.number().finite()),
  samples: z.number().int().nonnegative(),
  mae: z.number().nonnegative().nullable(),
  rmse: z.number().nonnegative().nullable(),
  baselineMae: z.number().nonnegative().nullable(),
  accepted: z.boolean(),
  reason: z.string(),
  trainedThrough: z.string(),
  validationWeeks: z.array(z.string()),
});
export type Model = z.infer<typeof modelSchema>;
export const forecastSchema = z.object({
  id,
  createdAt: timestamp,
  observationId: id,
  modelId: id,
  points: z.array(pointSchema),
  assumptions: z.array(z.string()),
});
export type Forecast = z.infer<typeof forecastSchema>;
export const restrictionSchema = z.object({
  id,
  date: z.string(),
  at: timestamp,
  plan: z.enum(planIds),
  people: z.number().int().positive(),
  ai: z.number().int().min(-1),
  final: z.number().int().min(-1),
  manual: z.boolean(),
  expiresAt: timestamp,
  updatedAt: timestamp,
  reason: z.string(),
});
export type Restriction = z.infer<typeof restrictionSchema>;
export const extensionInputSchema = z.object({
  now: timestamp,
  end: timestamp,
  start: timestamp,
  people: z.number().int().positive(),
  plan: z.enum(planIds),
  drink: z.enum(drinks),
  minutes: z
    .number()
    .int()
    .positive()
    .refine((v) => v % 30 === 0, "延長は30分単位です"),
  vacant: z.number().int().min(0).max(46),
  membership: z.boolean(),
  eligible: z.boolean(),
  observedAt: timestamp,
});
export type ExtensionInput = z.infer<typeof extensionInputSchema>;
export const candidateSchema = z.object({
  minutes: z.number().int().nonnegative(),
  revenue: z.number().nonnegative(),
  loss: z.number().nonnegative(),
  net: z.number().finite(),
  priceKnown: z.boolean(),
  reason: z.string(),
});
export type Candidate = z.infer<typeof candidateSchema>;
export const extensionSchema = z.object({
  id,
  input: extensionInputSchema,
  ai: z.number().int().min(-1),
  final: z.number().int().nonnegative(),
  status: z.enum(["allow", "shorten", "deny", "review"]),
  reason: z.string(),
  createdAt: timestamp,
  candidates: z.array(candidateSchema),
  forecast: z.array(pointSchema),
  included: z.enum(["yes", "no", "unknown"]),
  observationId: id,
  correctionId: z.string().nullable(),
});
export type Extension = z.infer<typeof extensionSchema>;
export const adjustmentSchema = z.object({
  id,
  extensionId: id,
  observationId: id,
  before: z.number().int().nonnegative(),
  after: z.number().int().nonnegative(),
  oldEnd: timestamp,
  newEnd: timestamp,
  createdAt: timestamp,
});
export type Adjustment = z.infer<typeof adjustmentSchema>;
export const auditSchema = z.object({
  id,
  at: timestamp,
  entity: z.string(),
  entityId: z.string(),
  action: z.string(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
});
export type Audit = z.infer<typeof auditSchema>;
