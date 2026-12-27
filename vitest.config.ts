import { defineConfig } from "vitest/config";

export default defineConfig({
    resolve: { tsconfigPaths: true },
    test: {
        name: "unit",
        globals: true,
        root: "./",
        include: ["src/**/*.spec.ts"],
        coverage: { include: ["src/**/*.ts"], exclude: ["src/**/*.spec.ts"] },
    },
});
