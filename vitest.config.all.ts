import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        projects: ["./vitest.config.ts", "./vitest.config.e2e.ts"],
        coverage: {
            include: ["src/**/*.ts"],
            exclude: ["src/**/*.spec.ts"],
            thresholds: {
                statements: 90,
                branches: 85,
                functions: 80,
                lines: 90,
            },
        },
    },
});
