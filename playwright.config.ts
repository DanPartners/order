import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: "http://localhost:3001",
    trace: "on-first-retry",
  },
  // A production build, as customers get it, on the shared ordering host (/<shop>), against a local Dan cloud.
  webServer: {
    command: "npm run build && npm run start",
    url: "http://localhost:3001",
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
    env: {
      NEXT_PUBLIC_DAN_CLOUD_URL: process.env.NEXT_PUBLIC_DAN_CLOUD_URL ?? "http://localhost:2290",
      NEXT_PUBLIC_DAN_ORDER_HOST: process.env.NEXT_PUBLIC_DAN_ORDER_HOST ?? "localhost:3001",
    },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
