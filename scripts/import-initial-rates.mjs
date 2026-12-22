// Read the supplied workbook into a reviewable, bundled initial data file.
import readXlsxFile from "read-excel-file/node";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
const filename = process.argv[2] ?? "料金表.xlsx";
const rows = await readXlsxFile(filename);
const names = {
  "3時間パック": "pack",
  フリータイム: "free",
  深夜フリー: "late",
  ZEROカラ: "zero",
  まふ: "mafu",
};
const rooms = [];
const drinks = {};
for (const row of rows) {
  const [range, name, price, note] = row;
  const time = String(range ?? "").match(
    /^(\d{1,2}):(\d{2})[〜～~](\d{1,2}):(\d{2})$/,
  );
  if (time && typeof price === "number") {
    const start = Number(time[1]) * 60 + Number(time[2]);
    const end = Number(time[3]) * 60 + Number(time[4]);
    const plan =
      name === "30分" ? (start < 1080 ? "day" : "night") : names[String(name)];
    if (!plan) throw new Error(`Unknown workbook plan: ${name}`);
    rooms.push({ plan, price, start, end, note: String(note ?? "") });
  }
  const option = {
    ドリンクバー: "bar",
    専用ドリンクバー: "zeroBar",
    プレミアムコース: "premium",
    スタンダードコース: "standard",
    レモンサワーコース: "lemon",
  }[String(name)];
  if (option && typeof price === "number") {
    drinks[option] = price;
    if (typeof note === "number") drinks[`${option}Flat`] = note;
  }
}
if (rooms.length !== 7 || Object.keys(drinks).length !== 8)
  throw new Error("Expected seven room plans and eight drink rates");
const data = {
  filename,
  sha256: createHash("sha256")
    .update(await readFile(filename))
    .digest("hex"),
  rooms,
  drinks,
  mafuCourseNote: String(
    rows.find((row) =>
      String(row[0]).includes("まふは飲み放題コース別"),
    )?.[0] ?? "",
  ),
};
await writeFile(
  "src/domain/rate-source.json",
  JSON.stringify(data, null, 2) + "\n",
);
console.log(
  `Imported ${rooms.length} plans and ${Object.keys(drinks).length} drink rates from ${filename}`,
);
