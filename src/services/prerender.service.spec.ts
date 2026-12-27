import { EventEmitter } from "node:events";
import { chromium, errors, type Browser, type Route } from "playwright";
import { config, loadConfig } from "../config.js";
import { LogLevels } from "../log-levels.js";
import { metrics, register } from "../metrics.js";
import { JsonLogger } from "./json-logger.service.js";
import { PrerenderService } from "./prerender.service.js";

function fixture() {
    const page = Object.assign(new EventEmitter(), {
        addInitScript: vi.fn(),
        setDefaultTimeout: vi.fn(),
        route: vi
            .fn<
                (
                    pattern: string,
                    handler: (route: Route) => Promise<void>,
                ) => Promise<void>
            >()
            .mockResolvedValue(undefined),
        goto: vi.fn(async (_url: string, _options: { waitUntil: string }) => ({
            status: () => 404,
        })),
        content: vi.fn(async () => "<html></html>"),
        evaluate: vi
            .fn<() => Promise<{ status?: string }>>()
            .mockResolvedValue({}),
    });
    const context = {
        newPage: vi.fn(async () => page),
        close: vi.fn(async () => {}),
    };
    const browser = {
        newContext: vi.fn(async () => context),
        close: vi.fn(async () => {}),
        isConnected: vi.fn(() => true),
    };
    const launch = vi
        .spyOn(chromium, "launch")
        .mockResolvedValue(browser as unknown as Browser);
    const logger = new JsonLogger();
    const logs = vi.spyOn(logger, "extraLogs").mockImplementation(() => {});
    vi.spyOn(logger, "error").mockImplementation(() => {});
    const service = new PrerenderService(logger);
    const client = new AbortController();
    const render = () =>
        service.render(
            new URL("https://example.test/"),
            "agent",
            client.signal,
        );
    return { browser, launch, context, page, render, logs, service, client };
}

describe("PrerenderService", () => {
    const original = { ...config };
    beforeEach(() => {
        register.resetMetrics();
        Object.assign(config, loadConfig({}));
    });
    afterEach(() => {
        Object.assign(config, original);
        vi.restoreAllMocks();
    });

    it.each([
        [undefined, 404],
        ["301", 301],
        ["400foo", 404],
        ["600", 404],
        ["101", 404],
    ] as const)(
        "validates meta status %s against the upstream fallback",
        async (status, expected) => {
            const { page, render, browser, context } = fixture();
            page.evaluate.mockResolvedValue({ status });
            expect((await render()).statusCode).toBe(expected);
            expect(context.close).toHaveBeenCalledBefore(browser.close);
            expect(browser.close).toHaveBeenCalledTimes(1);
        },
    );

    it("closes the browser even when context creation fails", async () => {
        const { browser, render } = fixture();
        browser.newContext.mockRejectedValue(new Error("context"));
        await expect(render()).rejects.toMatchObject({ status: 500 });
        expect(browser.close).toHaveBeenCalledOnce();
    });

    it.each(["newPage", "content", "evaluate"] as const)(
        "releases both resources when %s fails",
        async (step) => {
            const { browser, context, page, render } = fixture();
            const operation = step === "newPage" ? context.newPage : page[step];
            operation.mockRejectedValue(new Error(step));
            await expect(render()).rejects.toMatchObject({ status: 500 });
            expect(context.close).toHaveBeenCalledOnce();
            expect(browser.close).toHaveBeenCalledOnce();
            expect((await metrics.errors.get()).values).toMatchObject([
                { labels: { reason: "internal" }, value: 1 },
            ]);
            expect((await metrics.active.get()).values[0].value).toBe(0);
            expect((await metrics.contexts.get()).values[0].value).toBe(0);
        },
    );

    it("closes a browser that finishes launching after cancellation", async () => {
        const { client, browser, launch, render } = fixture();
        launch.mockImplementationOnce(async () => {
            expect((await metrics.active.get()).values[0].value).toBe(1);
            expect((await metrics.contexts.get()).values[0].value).toBe(0);
            client.abort();
            return browser as unknown as Browser;
        });
        await expect(render()).rejects.toMatchObject({ status: 499 });
        expect(browser.newContext).not.toHaveBeenCalled();
        expect(browser.close).toHaveBeenCalledOnce();
    });

    it("reports a lost browser as unavailable, not a bad gateway, and rechecks readiness", async () => {
        const { page, browser, launch, render, service } = fixture();
        browser.isConnected.mockReturnValue(false);
        page.goto.mockRejectedValue(new Error("disconnected"));
        await expect(render()).rejects.toMatchObject({ status: 503 });
        expect((await metrics.errors.get()).values).toMatchObject([
            { labels: { reason: "browser" }, value: 1 },
        ]);
        launch.mockRejectedValueOnce(new Error("unavailable"));
        expect(await service.isReady()).toBe(false);
        expect(await service.isReady()).toBe(true);
        expect(launch).toHaveBeenCalledTimes(3);
    });

    it("keeps the original error if both cleanup steps fail", async () => {
        const { browser, context, page, render } = fixture();
        page.goto.mockRejectedValue(new Error("navigation"));
        context.close.mockRejectedValue(new Error("context cleanup"));
        browser.close.mockRejectedValue(new Error("browser cleanup"));
        await expect(render()).rejects.toMatchObject({ status: 502 });
        expect(browser.close).toHaveBeenCalledOnce();
        expect(await register.metrics()).toContain("botview_render_active 0");
    });

    it("awaits route registration before navigation", async () => {
        const { page, render, browser } = fixture();
        page.route.mockRejectedValue(new Error("route setup"));
        await expect(render()).rejects.toMatchObject({ status: 500 });
        expect(page.goto).not.toHaveBeenCalled();
        expect(browser.close).toHaveBeenCalledOnce();
    });

    it.each([
        ["image", "logo", true],
        ["stylesheet", "main.css", true],
        ["media", "audio.mp3", true],
        ["font", "text.woff", true],
        ["script", "https://mc.yandex.ru/", true],
        ["xhr", "analytics", true],
        ["script", "main.js", false],
    ] as const)("routes %s %s (blocked: %s)", async (type, url, blocked) => {
        const { page, render } = fixture();
        config.blockUrlsRegex = [/analytics/];
        await render();
        const handler = page.route.mock.calls[0][1];
        const abort = vi.fn();
        const proceed = vi.fn();
        await handler({
            request: () => ({ resourceType: () => type, url: () => url }),
            abort,
            continue: proceed,
        } as unknown as Route);
        expect(abort).toHaveBeenCalledTimes(blocked ? 1 : 0);
        expect(proceed).toHaveBeenCalledTimes(blocked ? 0 : 1);
        expect((await metrics.blocked.get()).values).toMatchObject(
            blocked ? [{ labels: { type }, value: 1 }] : [],
        );
    });

    it("skips routing entirely with all blocking disabled", async () => {
        const { render, page } = fixture();
        config.blockedTypes.clear();
        config.blockUrls = [];
        await render();
        expect(page.route).not.toHaveBeenCalled();
    });

    it.each(["load", "domcontentloaded", "networkidle", "commit"] as const)(
        "passes %s through to navigation",
        async (waitUntil) => {
            const { render, page } = fixture();
            config.waitUntil = loadConfig({
                BOTVIEW_WAIT_UNTIL: waitUntil,
            }).waitUntil;
            await render();
            expect(page.goto.mock.calls[0][1].waitUntil).toBe(waitUntil);
        },
    );

    it("tracks requests by identity even when URLs repeat", async () => {
        const { page, render, logs } = fixture();
        const first = { url: () => "same" };
        const second = { url: () => "same" };
        page.goto.mockImplementation(async () => {
            const clock = vi.spyOn(performance, "now").mockReturnValue(10);
            page.emit("request", first);
            clock.mockReturnValue(25);
            page.emit("request", second);
            page.emit("requestfailed", second);
            page.emit("requestfinished", { url: () => "unknown" });
            clock.mockReturnValue(100);
            throw new errors.TimeoutError("navigation");
        });
        await expect(render()).rejects.toMatchObject({ status: 504 });
        expect(logs).toHaveBeenCalledWith("Leaked requests", LogLevels.ERROR, {
            requests: [{ url: "same", time: 90 }],
        });
        expect(await register.metrics()).toContain(
            "botview_render_timeouts_total 1",
        );
    });

    it.each([
        ["cancelled", 499],
        ["shutdown", 503],
    ] as const)(
        "interrupts pending navigation on %s",
        async (reason, status) => {
            const { page, client, browser, render, service } = fixture();
            page.goto.mockImplementation(
                () =>
                    new Promise<never>((_, reject) => {
                        browser.close.mockImplementation(async () =>
                            reject(new Error("browser closed")),
                        );
                        if (reason === "shutdown") service.onModuleDestroy();
                        else client.abort();
                    }),
            );
            await expect(render()).rejects.toMatchObject({ status });
            expect(browser.close).toHaveBeenCalledOnce();
            expect((await metrics.errors.get()).values).toMatchObject([
                { labels: { reason }, value: 1 },
            ]);
            expect((await metrics.timeouts.get()).values[0].value).toBe(0);
        },
    );

    it("interrupts content extraction at the total deadline", async () => {
        const { page, browser, render } = fixture();
        config.renderTimeout = 30;
        page.content.mockImplementation(
            () =>
                new Promise<string>((_, reject) => {
                    browser.close.mockImplementation(async () => {
                        reject(new Error("closed"));
                    });
                }),
        );
        await expect(render()).rejects.toMatchObject({ status: 504 });
        expect(browser.close).toHaveBeenCalledOnce();
    });

    it("reports launch failures and recovers with a single shared readiness probe", async () => {
        const { launch, service, render, browser } = fixture();
        launch.mockRejectedValueOnce(new Error("launch"));
        await expect(render()).rejects.toMatchObject({ status: 503 });
        expect(
            await Promise.all([service.isReady(), service.isReady()]),
        ).toEqual([true, true]);
        expect(await service.isReady()).toBe(true);
        expect(launch).toHaveBeenCalledTimes(2);
        expect(browser.close).toHaveBeenCalledOnce();
        service.onModuleDestroy();
        expect(await service.isReady()).toBe(false);
    });

    it("scopes encoded credentials to the configured origin", async () => {
        const { browser, render } = fixture();
        config.basicAuthParsed = loadConfig({
            BOTVIEW_BASIC_AUTHS: "https%3A%2F%2Fexample.test:user:p%3Aw",
        }).basicAuthParsed;
        await render();
        expect(browser.newContext).toHaveBeenCalledWith(
            expect.objectContaining({
                httpCredentials: {
                    origin: "https://example.test",
                    username: "user",
                    password: "p:w",
                },
            }),
        );
    });

    it("does not configure credentials for another origin", async () => {
        const { browser, render } = fixture();
        config.basicAuthParsed = loadConfig({
            BOTVIEW_BASIC_AUTHS: "https%3A%2F%2Fexample.test%3A8443:user:pass",
        }).basicAuthParsed;
        await render();
        expect(browser.newContext).toHaveBeenCalledWith(
            expect.objectContaining({ httpCredentials: undefined }),
        );
    });
});
