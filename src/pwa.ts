export interface PwaState {
  registration: ServiceWorkerRegistration | null;
  waiting: boolean;
  offlineReady: boolean;
  error: string;
}
export function setupPwa(notify: (state: PwaState) => void) {
  if (!("serviceWorker" in navigator) || !import.meta.env.PROD) return;
  let reg: ServiceWorkerRegistration;
  let ready = false;
  const emit = (error = "") =>
    notify({
      registration: reg,
      waiting: !!reg?.waiting,
      offlineReady: ready,
      error,
    });
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: "none" })
    .then((r) => {
      reg = r;
      emit();
      r.addEventListener("updatefound", () => {
        const worker = r.installing;
        worker?.addEventListener("statechange", () => {
          if (worker.state === "installed") emit();
        });
      });
      navigator.serviceWorker.ready
        .then(() => {
          ready = true;
          emit();
        })
        .catch(() => emit("オフライン準備が完了しませんでした"));
    })
    .catch(() =>
      notify({
        registration: null,
        waiting: false,
        offlineReady: false,
        error:
          "オフライン準備に失敗しました。通信とストレージを確認してください。",
      }),
    );
}
export function activateUpdate(registration: ServiceWorkerRegistration) {
  if (!registration.waiting) throw new Error("待機中の更新はありません");
  navigator.serviceWorker.addEventListener(
    "controllerchange",
    () => window.location.reload(),
    { once: true },
  );
  registration.waiting.postMessage({ type: "SKIP_WAITING" });
}
