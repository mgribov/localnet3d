// Another built page can be tried with LOCALNET3D_PAGE.
import { defineConfig } from "@playwright/test";
const PORT = 8432;
export default defineConfig({
  testDir: ".", timeout: 45_000, workers: 6, fullyParallel: true, reporter: "line", outputDir: "../test-results",
  use: { viewport: { width: 1280, height: 720 }, launchOptions: { args: ["--use-angle=gl", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"] } },
  // Every worker has a demo of its own, because tests cause trouble in it.
  webServer: [0, 1, 2, 3, 4, 5].map((n) => ({ command: `node --disable-warning=ExperimentalWarning ../server/src/main.ts start --demo --port=${PORT + n}`, port: PORT + n, reuseExistingServer: false })),
});
