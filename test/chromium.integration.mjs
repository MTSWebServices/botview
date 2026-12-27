import assert from "node:assert/strict";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

// Only run inside a fresh Linux container with its own PID namespace and init.
function chromiumProcesses() {
    return readdirSync("/proc").filter((pid) => {
        if (!/^\d+$/.test(pid)) return false;
        try {
            // comm includes zombies, unlike cmdline. Linux truncates long names.
            return /^(chrome|chromium|headless_shell)/.test(
                readFileSync(`/proc/${pid}/comm`, "utf8"),
            );
        } catch (error) {
            if (error.code === "ENOENT" || error.code === "ESRCH") return false;
            throw error;
        }
    });
}

async function assertIdle() {
    const deadline = performance.now() + 5000;
    while (chromiumProcesses().length && performance.now() < deadline) {
        await delay(50);
    }
    assert.deepEqual(
        chromiumProcesses(),
        [],
        "Chromium PIDs still present after cleanup",
    );
}

process.env.BOTVIEW_NAV_TIMEOUT = "2000";
process.env.BOTVIEW_LOG_LEVEL = "fatal";
await import("./dist/main.js");
const site = createServer((req, res) => {
    if (req.url === "/ok") {
        res.setHeader("Content-Type", "text/html");
        res.end("<main>fixture</main>");
    }
    // Other requests stay open until cancellation or timeout.
});
site.listen(0, "127.0.0.1");
await once(site, "listening");
const service = "http://127.0.0.1:3000";
const render = `${service}/render/http://127.0.0.1:${site.address().port}`;

assert.deepEqual(chromiumProcesses(), []);
for (const scenario of ["ok", "timeout", "disconnect"]) {
    for (let i = 0; i < 2; i++) {
        const client = new AbortController();
        const reached = once(site, "request", {
            signal: AbortSignal.timeout(15000),
        });
        const response = fetch(`${render}/${scenario}`, {
            signal: client.signal,
        });
        await reached;
        assert.ok(
            chromiumProcesses().length > 0,
            "Expected a live Chromium process",
        );
        if (scenario === "disconnect") {
            client.abort();
            await assert.rejects(response, { name: "AbortError" });
        } else {
            const result = await response;
            assert.equal(result.status, scenario === "ok" ? 200 : 504);
            assert.match(
                await result.text(),
                scenario === "ok" ? /<main>fixture/ : /Render timed out/,
            );
        }
        await assertIdle();
    }
    console.log(`Chromium cleanup: ${scenario} passed`);
}
const metrics = await (await fetch(`${service}/metrics`)).text();
assert.match(metrics, /^botview_render_errors_total\{reason="cancelled"\} 2$/m);
assert.match(metrics, /^botview_render_timeouts_total 2$/m);
site.close();
process.exit(0);
