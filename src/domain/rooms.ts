import { ROOMS } from "./time";

export function occupiedRooms(vacant: string | number): number | null {
  if (typeof vacant === "string" && vacant.trim() === "") return null;
  const value = Number(vacant);
  return Number.isInteger(value) && value >= 0 && value <= ROOMS
    ? ROOMS - value
    : null;
}

export function occupiedRoomsHint(occupied: number | null): string {
  return occupied === null
    ? "使用中室数は未確定（空室数は0〜46の整数）"
    : `使用中 ${occupied}室以下`;
}
