import React from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import App, { ErrorBoundary } from "./App";
import { RuntimeProvider, createRuntime } from "./runtime";
import { prepareRunSelection } from "./data/run-session";
const root = createRoot(document.getElementById("root")!);
root.render(
  <main className="loading-screen">実行モードを準備しています…</main>,
);
prepareRunSelection(sessionStorage)
  .then((selection) => {
    const runtime = createRuntime(selection);
    root.render(
      <React.StrictMode>
        <ErrorBoundary>
          <RuntimeProvider runtime={runtime}>
            <App />
          </RuntimeProvider>
        </ErrorBoundary>
      </React.StrictMode>,
    );
  })
  .catch((error) =>
    root.render(
      <main className="fatal">
        <h1>実行モードを準備できませんでした</h1>
        <p role="alert">
          {error instanceof Error ? error.message : String(error)}
        </p>
        <p>
          本番データは削除していません。開いている別タブを閉じ、再読み込みしてください。
        </p>
        <button className="primary" onClick={() => location.reload()}>
          再読み込み
        </button>
      </main>,
    ),
  );
