import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import { chromium } from "playwright";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import type { App } from "supertest/types.js";
import { AppModule } from "../src/app.module.js";
import { config, loadConfig } from "../src/config.js";
import { register } from "../src/metrics.js";
import { PrerenderService } from "../src/services/prerender.service.js";

describe("Botview (e2e)", () => {
    let app: INestApplication<App>;
    let origin: string;
    let failedNavigations = 0;
    let activeSlowRequests = 0;
    const waiting: ServerResponse[] = [];
    const resources: string[] = [];
    const site = createServer((req, res) => {
        if (req.url === "/slow") {
            activeSlowRequests++;
            res.once("close", () => {
                activeSlowRequests--;
            });
            return; // Hold the response open until Chromium cancels the navigation.
        }
        if (req.url === "/sync") {
            // Neither tab may read storage until both tabs have written it.
            waiting.push(res);
            if (waiting.length === 2) {
                for (const response of waiting.splice(0)) response.end("ok");
            }
            return;
        }
        if (req.url?.startsWith("/asset/")) {
            resources.push(req.url);
            res.setHeader(
                "Content-Type",
                req.url.endsWith(".css") ? "text/css" : "text/javascript",
            );
            res.end();
            return;
        }
        if (req.url === "/moved") {
            res.writeHead(302, { Location: "/not-found" });
            res.end();
            return;
        }
        if (
            req.url === "/private" &&
            req.headers.authorization !==
                `Basic ${Buffer.from("test:p:a,ss").toString("base64")}`
        ) {
            res.writeHead(401, { "WWW-Authenticate": 'Basic realm="fixture"' });
            res.end("Auth required");
            return;
        }
        if (req.url === "/unreachable") {
            failedNavigations++;
            res.destroy();
            return;
        }
        if (req.url === "/not-found") res.statusCode = 404;
        if (req.url === "/down") res.statusCode = 503;
        let meta = "";
        if (req.url === "/missing")
            meta = '<meta name="prerender-status" content="404">';
        if (req.url === "/redirect")
            meta =
                '<meta name="prerender-status" content="301"><meta name="prerender-location" content="/new">';
        if (req.url === "/bad-meta") {
            res.statusCode = 410;
            meta = '<meta name="prerender-status" content="200oops">';
        }
        res.setHeader("Content-Type", "text/html");
        if (req.url?.startsWith("/storage?")) {
            res.end(`<main></main><script>
                const id = location.search.slice(1);
                const before = document.cookie || localStorage.getItem('id') || 'empty';
                document.cookie = 'session=' + id;
                localStorage.setItem('id', id);
                fetch('/sync').then(() => {
                    document.querySelector('main').textContent = [before, document.cookie,
                        localStorage.getItem('id'), window.prerender.userAgent].join('|');
                });
            </script>`);
            return;
        }
        if (req.url === "/viewport") {
            res.end(
                `<main></main><script>document.querySelector('main').textContent = innerWidth + 'x' + innerHeight</script>`,
            );
            return;
        }
        if (req.url === "/assets") {
            res.end(
                '<link rel="stylesheet" href="/asset/main.css"><img src="/asset/logo.png"><script src="/asset/main.js"></script>',
            );
            return;
        }
        res.end(`<!DOCTYPE html><html><head>${meta}</head><body>
      <main></main><script>
        document.querySelector('main').textContent = window.prerender.userAgent + location.search;
      </script></body></html>`);
    });

    beforeAll(async () => {
        const module = await Test.createTestingModule({
            imports: [AppModule],
        }).compile();
        app = module.createNestApplication();
        await app.listen(0, "127.0.0.1");
        site.listen(0, "127.0.0.1");
        await once(site, "listening");
        const address = site.address();
        if (!address || typeof address === "string")
            throw new Error("Expected TCP address");
        origin = `http://127.0.0.1:${address.port}`;
    });

    beforeEach(() => {
        register.resetMetrics();
        Object.assign(config, loadConfig({ BOTVIEW_LOG_LEVEL: "fatal" }));
        resources.length = 0;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    afterAll(async () => {
        site.closeAllConnections();
        await app.close();
        await site[Symbol.asyncDispose]();
    });

    it("renders JavaScript with the original user agent and query", async () => {
        const response = await request(app.getHttpServer())
            .get(`/render/${origin}/page?foo=bar`)
            .set("User-Agent", "test-agent")
            .expect(200)
            .expect("Content-Type", "text/html; charset=utf-8");
        expect(response.text).toContain("<!DOCTYPE html>");
        expect(response.text).toContain("<main>test-agent?foo=bar</main>");
    }, 60000);

    it("rejects an empty URL", async () => {
        await request(app.getHttpServer()).get("/render/").expect(400);
    });

    it("authenticates with individually encoded fields", async () => {
        const previous = config.basicAuthParsed;
        try {
            config.basicAuthParsed = loadConfig({
                BOTVIEW_BASIC_AUTHS: [origin, "test", "p:a,ss"]
                    .map(encodeURIComponent)
                    .join(":"),
            }).basicAuthParsed;
            await request(app.getHttpServer())
                .get(`/render/${origin}/private`)
                .expect(200)
                .expect(/<main>/);
        } finally {
            config.basicAuthParsed = previous;
        }
    }, 60000);

    it("returns 504 on a stalled page and releases resources", async () => {
        const previous = config.navTimeout;
        try {
            config.navTimeout = 2000;
            await request(app.getHttpServer())
                .get(`/render/${origin}/slow`)
                .expect(504)
                .expect(/Render timed out/);
            await request(app.getHttpServer())
                .get("/metrics")
                .expect(/^botview_render_requests_total\{status="504"\} 1$/m)
                .expect(/^botview_render_errors_total\{reason="timeout"\} 1$/m)
                .expect(/^botview_render_timeouts_total 1$/m)
                .expect(/botview_render_active 0/)
                .expect(/botview_browser_contexts_active 0/);
        } finally {
            config.navTimeout = previous;
        }
    }, 60000);

    it("cancels a live HTTP request and balances gauges on disconnect", async () => {
        const client = new AbortController();
        const response = fetch(`${await app.getUrl()}/render/${origin}/slow`, {
            signal: client.signal,
        });
        try {
            await vi.waitFor(() => expect(activeSlowRequests).toBe(1), {
                timeout: 10000,
            });
            await request(app.getHttpServer())
                .get("/metrics")
                .expect(/^botview_render_active 1$/m)
                .expect(/^botview_browser_contexts_active 1$/m);
        } finally {
            client.abort();
            await expect(response).rejects.toMatchObject({
                name: "AbortError",
            });
        }
        await vi.waitFor(
            async () => {
                expect(activeSlowRequests).toBe(0);
                await request(app.getHttpServer())
                    .get("/metrics")
                    .expect(
                        /^botview_render_requests_total\{status="499"\} 1$/m,
                    )
                    .expect(
                        /^botview_render_errors_total\{reason="cancelled"\} 1$/m,
                    )
                    .expect(/^botview_render_active 0$/m)
                    .expect(/^botview_browser_contexts_active 0$/m);
            },
            { timeout: 10000 },
        );
    }, 30000);

    it("returns 502 specifically for failed navigation", async () => {
        await request(app.getHttpServer())
            .get(`/render/${origin}/unreachable`)
            .expect(502)
            .expect("Content-Type", /json/)
            .expect(({ body }) => {
                expect(body.message).toBe("Navigation failed");
            });
        expect(failedNavigations).toBeGreaterThan(0);
    }, 60000);

    it.each([
        ["not-found", 404],
        ["down", 503],
        ["moved", 404],
        ["bad-meta", 410],
    ] as const)(
        "preserves the origin status for /%s",
        async (path, status) => {
            await request(app.getHttpServer())
                .get(`/render/${origin}/${path}`)
                .expect(status)
                .expect(/<main>/);
        },
        60000,
    );

    it("resolves explicit redirect metadata against the site", async () => {
        await request(app.getHttpServer())
            .get(`/render/${origin}/redirect`)
            .expect(301)
            .expect("Location", `${origin}/new`);
    }, 60000);

    it("isolates cookies, localStorage and user agents in parallel and subsequent renders", async () => {
        const launch = vi.spyOn(chromium, "launch");
        for (const ids of [
            ["a", "b"],
            ["c", "d"],
        ]) {
            await Promise.all(
                ids.map(async (id) => {
                    const response = await request(app.getHttpServer())
                        .get(`/render/${origin}/storage?${id}`)
                        .set("User-Agent", `agent-${id}`)
                        .expect(200);
                    expect(response.text).toContain(
                        `<main>empty|session=${id}|${id}|agent-${id}</main>`,
                    );
                }),
            );
        }
        expect(launch).toHaveBeenCalledTimes(4);
        for (const result of launch.mock.results) {
            expect((await result.value).isConnected()).toBe(false);
        }
    }, 60000);

    it("applies the configured viewport to Chromium", async () => {
        config.viewport = { width: 1024, height: 768 };
        await request(app.getHttpServer())
            .get(`/render/${origin}/viewport`)
            .expect(200)
            .expect(/<main>1024x768<\/main>/);
    }, 60000);

    it.each([true, false])(
        "enforces resource blocking in Chromium: %s",
        async (block) => {
            if (!block) {
                config.blockedTypes.clear();
                config.blockUrls = [];
            }
            await request(app.getHttpServer())
                .get(`/render/${origin}/assets`)
                .expect(200);
            expect(resources.sort()).toEqual(
                block
                    ? ["/asset/main.js"]
                    : ["/asset/logo.png", "/asset/main.css", "/asset/main.js"],
            );
        },
        60000,
    );

    it("reports unavailable Chromium without failing liveness", async () => {
        const probe = vi
            .spyOn(app.get(PrerenderService), "isReady")
            .mockResolvedValue(false);
        await request(app.getHttpServer()).get("/health/live").expect(200);
        expect(probe).not.toHaveBeenCalled();
        await request(app.getHttpServer())
            .get("/health/ready")
            .expect(503)
            .expect(/Browser unavailable/);
    }, 60000);

    it("reports liveness and readiness", async () => {
        for (const endpoint of ["live", "ready"]) {
            await request(app.getHttpServer())
                .get(`/health/${endpoint}`)
                .expect(200, { status: "ok" });
        }
    }, 60000);

    it("returns the status specified by prerender-status", async () => {
        await request(app.getHttpServer())
            .get(`/render/${encodeURIComponent(`${origin}/missing`)}`)
            .expect(404)
            .expect(/<meta name="prerender-status" content="404">/);
    }, 60000);

    it("records one completed render in Prometheus", async () => {
        await request(app.getHttpServer())
            .get(`/render/${origin}/page`)
            .expect(200);
        await request(app.getHttpServer())
            .get("/metrics")
            .expect(200)
            .expect("Content-Type", /text\/plain/)
            .expect(/process_cpu_user_seconds_total/)
            .expect(/botview_render_active 0/)
            .expect(/botview_browser_contexts_active 0/)
            .expect(/^botview_render_requests_total\{status="200"\} 1$/m)
            .expect(/^botview_render_duration_seconds_count 1$/m)
            .expect(/^botview_render_html_bytes_count 1$/m);
    }, 60000);
});
