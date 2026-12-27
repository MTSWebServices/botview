import { defineConfig } from "vitest/config";

export default defineConfig({
    resolve: { tsconfigPaths: true },
    test: {
        name: "e2e",
        globals: true,
        root: "./",
        include: ["test/**/*.e2e-spec.ts"],
        setupFiles: ["./test/setup-env.ts"],
    },
});
