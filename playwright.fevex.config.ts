import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const fevex = process.env.FEVEX_REPO;
const temporary = process.env.UNFOL_E2E_DIR;
if (!fevex || !temporary) throw new Error("Run this suite with pnpm test:e2e:fevex.");
const apiPort = process.env.UNFOL_E2E_API_PORT ?? "3191";
const webPort = process.env.UNFOL_E2E_WEB_PORT ?? "3190";
const api = `http://127.0.0.1:${apiPort}`;
const web = `http://127.0.0.1:${webPort}`;
const playgroundPort = process.env.UNFOL_E2E_PLAYGROUND_PORT ?? "3192";
const playground = `http://127.0.0.1:${playgroundPort}`;
process.env.UNFOL_E2E_PLAYGROUND = playground;
process.env.UNFOL_E2E_API = api;

export default defineConfig({
  forbidOnly: !!process.env.CI,
  testDir: "./e2e-fevex",
  outputDir: "./test-results/fevex",
  reporter: "list",
  workers: 1,
  use: { baseURL: web, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "bun src/main.ts",
      cwd: join(fevex, "examples/nest-api"),
      url: api,
      env: {
        FEVEX_PORT: apiPort,
        FEVEX_DEMO_AUTH: "1",
        FEVEX_UNFOL_TEST: "1",
        FEVEX_UNFOL_DIR: join(temporary, "unfol"),
        FEVEX_DB_PATH: join(temporary, "runs.sqlite"),
        FEVEX_OWNERS_PATH: join(temporary, "owners.json"),
        FEVEX_UNFOL_CHAT_DB: join(temporary, "chat.sqlite"),
        FEVEX_UNFOL_ARTIFACTS: join(temporary, "artifacts"),
        FEVEX_UNFOL_ARTIFACT_CATALOG: join(temporary, "artifact-catalog.sqlite"),
        FEVEX_UNFOL_REVIEWS_DB: join(temporary, "erp-reviews.sqlite"),
        FEVEX_UNFOL_ERP_DB: join(temporary, "mock-erp.sqlite"),
      },
    },
    {
      command: `pnpm dev --host 127.0.0.1 --port ${Number(playgroundPort)}`,
      url: playground,
      env: { VITE_FEVEX_API_URL: api },
    },
    {
      command: `bun run dev --hostname 127.0.0.1 --port ${Number(webPort)}`,
      cwd: join(fevex, "examples/next-playground"),
      url: web,
      timeout: 120_000,
      env: { NEXT_PUBLIC_NEST_API_URL: api, NEXT_PUBLIC_UNFOL_TEST: "1", FEVEX_NEXT_DIST_DIR: ".next-unfol-e2e" },
    },
  ],
});
