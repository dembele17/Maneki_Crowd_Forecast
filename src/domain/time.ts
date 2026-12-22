export const ROOMS = 46;
export const HALF_HOUR = 30 * 60_000;
export const iso = (d: Date = new Date()) => d.toISOString();
export function jst(d: Date | string = new Date()) {
  const x = new Date(new Date(d).getTime() + 9 * 3600_000);
  return {
    date: x.toISOString().slice(0, 10),
    minute: x.getUTCHours() * 60 + x.getUTCMinutes(),
    day: x.getUTCDay(),
  };
}
export const at = (date: string, time: string) =>
  new Date(`${date}T${time}:00+09:00`);
export const hm = (minute: number) =>
  `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
export const clock = (d: string | Date) => hm(jst(d).minute);
export const displayDate = (d: string | Date) =>
  new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(new Date(d));
export const stamp = (d: string | Date) => `${jst(d).date} ${clock(d)}`;
export const inHours = (d: Date | string) => {
  const t = jst(d);
  return t.day === 6 && t.minute >= 720 && t.minute <= 1380;
};
export function latestSunday(d = new Date()) {
  const t = jst(d);
  const local = at(t.date, "00:00");
  local.setTime(local.getTime() - t.day * 86400_000);
  return jst(local).date;
}
export function nextSaturday(d = new Date()) {
  const t = jst(d);
  return jst(
    new Date(at(t.date, "12:00").getTime() + ((6 - t.day + 7) % 7) * 86400_000),
  ).date;
}
export const uid = () => crypto.randomUUID();
