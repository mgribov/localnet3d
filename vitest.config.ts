import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["{engine,inputs,server,setup,web}/**/*.test.ts"], testTimeout: 5000 } });
