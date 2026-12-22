import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, extname } from "node:path";
test("更新前の外部バックアップ確認・Service Worker更新後もIndexedDBを保持", async ({
  browser,
}) => {
  let revision = 1;
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    const file = resolve("dist", path === "/" ? "index.html" : path.slice(1));
    if (!file.startsWith(resolve("dist") + "/")) {
      res.writeHead(403).end();
      return;
    }
    try {
      let body = await readFile(file);
      if (path === "/sw.js" && revision === 2)
        body = Buffer.from(
          body
            .toString()
            .replace('const CACHE="maneki-', 'const CACHE="maneki-update-'),
        );
      const mime: Record<string, string> = {
        ".html": "text/html",
        ".js": "application/javascript",
        ".css": "text/css",
        ".png": "image/png",
        ".svg": "image/svg+xml",
        ".webmanifest": "application/manifest+json",
      };
      res
        .writeHead(200, {
          "Content-Type": mime[extname(file)] ?? "application/octet-stream",
          "Cache-Control": "no-store",
        })
        .end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(4174, "127.0.0.1", r));
  const context = await browser.newContext({
    viewport: { width: 1194, height: 834 },
    timezoneId: "Asia/Tokyo",
  });
  const page = await context.newPage();
  try {
    await page.clock.install({ time: new Date("2026-10-31T13:00:00+09:00") });
    await page.goto("http://127.0.0.1:4174");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "データ入力", exact: true })
      .click();
    await page.getByLabel("対象時間帯").selectOption("13:00");
    await page.getByLabel("空室数（室）", { exact: true }).fill("21");
    await page.getByLabel("今後30分以内の退室予定（室）").fill("2");
    await page.getByRole("button", { name: "実測を保存", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("実測を保存");
    revision = 2;
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg?.update();
    });
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "設定・管理", exact: true })
      .click();
    await page.getByRole("tab", { name: "アプリ更新", exact: true }).click();
    await expect(
      page.getByText("新しいバージョンがあります", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "3. 更新して再読み込み", exact: true }),
    ).toBeDisabled();
    const download = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "1. バックアップを保存", exact: true })
      .click();
    await download;
    await page
      .getByRole("button", { name: "2. 外部保存完了", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "3. 更新して再読み込み", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "3. 更新して再読み込み", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "今日の状況を、ひと目で。" }),
    ).toBeVisible();
    await expect(page.locator(".stat.featured .stat-value")).toContainText(
      "21",
    );
    expect(await page.evaluate(async () => await caches.keys())).toHaveLength(
      1,
    );
  } finally {
    await context.close();
    await new Promise<void>((r, e) =>
      server.close((error) => (error ? e(error) : r())),
    );
  }
});
