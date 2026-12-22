import { createContext, useContext, type ReactNode } from "react";
import { db, Store } from "./data/db";
import { TEST_DB_NAME, type RunMode } from "./domain/environment";
import type { RunSelection } from "./data/run-session";
export interface Runtime {
  mode: RunMode;
  store: Store;
  now: () => Date;
}
export function createRuntime(selection: RunSelection): Runtime {
  const startedAt = selection.realStartedAt ?? Date.now();
  const now =
    selection.mode === "test"
      ? () => new Date(Date.parse(selection.virtualAt) + Date.now() - startedAt)
      : () => new Date();
  return {
    mode: selection.mode,
    now,
    store:
      selection.mode === "test"
        ? new Store(TEST_DB_NAME, { mode: "test", now })
        : db,
  };
}
const RuntimeContext = createContext<Runtime | null>(null);
export function RuntimeProvider({
  runtime,
  children,
}: {
  runtime: Runtime;
  children: ReactNode;
}) {
  return (
    <RuntimeContext.Provider value={runtime}>
      {children}
    </RuntimeContext.Provider>
  );
}
export function useRuntime() {
  const value = useContext(RuntimeContext);
  if (!value) throw new Error("実行環境が設定されていません");
  return value;
}
