import {
    BadGatewayException,
    GatewayTimeoutException,
    HttpException,
    Injectable,
    InternalServerErrorException,
    type OnModuleDestroy,
    ServiceUnavailableException,
} from "@nestjs/common";
import {
    chromium,
    errors,
    type Browser,
    type BrowserContext,
    type Page,
    type Request,
} from "playwright";
import { config } from "../config.js";
import { LogLevels } from "../log-levels.js";
import { metrics } from "../metrics.js";
import { JsonLogger } from "./json-logger.service.js";

export interface RenderResult {
    pageContent: string;
    statusCode: number;
    location?: string;
}

const consoleLevels = new Map<string, LogLevels>([
    ["log", LogLevels.INFO],
    ["debug", LogLevels.DEBUG],
    ["info", LogLevels.INFO],
    ["error", LogLevels.ERROR],
    ["warning", LogLevels.WARN],
    ["trace", LogLevels.TRACE],
]);

@Injectable()
export class PrerenderService implements OnModuleDestroy {
    private readonly shutdown = new AbortController();
    private ready = false;
    private probe?: Promise<boolean>;

    constructor(private readonly logger: JsonLogger) {}

    onModuleDestroy() {
        this.shutdown.abort();
    }

    private async launch() {
        try {
            const browser = await chromium.launch({
                timeout: config.renderTimeout,
                chromiumSandbox: config.chromiumSandbox,
                handleSIGINT: false,
                handleSIGTERM: false,
                handleSIGHUP: false,
            });
            this.ready = true;
            return browser;
        } catch (error) {
            this.ready = false;
            throw error;
        }
    }

    async isReady(): Promise<boolean> {
        if (this.shutdown.signal.aborted) return false;
        if (this.probe) return this.probe;
        if (this.ready) return true;
        // Probe once, then rely on actual launches until one fails.
        this.probe = this.launch()
            .then(async (browser) => {
                await browser.close();
                return !this.shutdown.signal.aborted;
            })
            .catch((error: unknown) => {
                this.ready = false;
                this.logger.error(`Browser probe failed: ${String(error)}`);
                return false;
            })
            .finally(() => {
                this.probe = undefined;
            });
        return this.probe;
    }

    async render(
        url: URL,
        userAgent: string | undefined,
        client: AbortSignal,
    ): Promise<RenderResult> {
        const deadline = AbortSignal.timeout(config.renderTimeout);
        const signal = AbortSignal.any([
            client,
            deadline,
            this.shutdown.signal,
        ]);
        const requests = new Map<Request, number>();
        const stopTimer = metrics.duration.startTimer();
        metrics.active.inc();
        let browser: Browser | undefined;
        let context: BrowserContext | undefined;
        let closing: Promise<void> | undefined;
        let stage = "launch";
        const closeBrowser = () => {
            closing ??= browser?.close().catch((error: unknown) => {
                this.logger.error(`Browser cleanup failed: ${String(error)}`);
            });
            return closing;
        };

        try {
            signal.throwIfAborted();
            browser = await this.launch();
            signal.throwIfAborted();
            signal.addEventListener("abort", closeBrowser, { once: true });
            stage = "context";
            const auth = config.basicAuthParsed.find(({ prefix }) =>
                url.href.startsWith(prefix),
            );
            context = await browser.newContext({
                viewport: config.viewport,
                httpCredentials: auth?.credentials,
            });
            metrics.contexts.inc();
            const page = await context.newPage();
            await page.addInitScript(
                (data) => {
                    Reflect.set(window, "prerender", data);
                },
                { userAgent },
            );
            page.setDefaultTimeout(config.defaultTimeout);
            this.observePage(page, requests);
            await this.setResourceBlocking(page);

            stage = "navigation";
            const response = await page.goto(url.href, {
                waitUntil: config.waitUntil,
                timeout: config.navTimeout,
                signal,
            });
            stage = "content";
            const pageContent = await page.content();
            const meta = await page.evaluate(() => ({
                status: document.head
                    ?.querySelector('meta[name="prerender-status"]')
                    ?.getAttribute("content")
                    ?.trim(),
                location: document.head
                    ?.querySelector('meta[name="prerender-location"]')
                    ?.getAttribute("content"),
            }));
            signal.throwIfAborted();
            const statusCode =
                meta.status && /^[2-5]\d{2}$/.test(meta.status)
                    ? Number(meta.status)
                    : (response?.status() ?? 200);
            const result: RenderResult = { statusCode, pageContent };
            if (
                [301, 302, 303, 307, 308].includes(statusCode) &&
                meta.location
            ) {
                const location = URL.parse(meta.location, page.url());
                if (location && /^https?:$/.test(location.protocol))
                    result.location = location.href;
            }
            metrics.html.observe(Buffer.byteLength(pageContent));
            return result;
        } catch (error) {
            let failure: HttpException;
            let reason: string;
            if (client.aborted) {
                reason = "cancelled";
                failure = new HttpException("Client disconnected", 499);
            } else if (this.shutdown.signal.aborted) {
                reason = "shutdown";
                failure = new ServiceUnavailableException(
                    "Service shutting down",
                );
            } else if (
                deadline.aborted ||
                error instanceof errors.TimeoutError
            ) {
                reason = "timeout";
                failure = new GatewayTimeoutException("Render timed out");
                metrics.timeouts.inc();
                const now = performance.now();
                this.logger.extraLogs("Leaked requests", LogLevels.ERROR, {
                    requests: Array.from(requests, ([request, start]) => ({
                        url: request.url(),
                        time: now - start,
                    })),
                });
            } else if (!browser?.isConnected()) {
                reason = "browser";
                this.ready = false;
                failure = new ServiceUnavailableException(
                    "Browser unavailable",
                );
            } else if (stage === "navigation") {
                reason = "navigation";
                failure = new BadGatewayException("Navigation failed");
            } else {
                reason = "internal";
                failure = new InternalServerErrorException("Render failed");
            }
            metrics.errors.inc({ reason });
            this.logger.extraLogs(
                "Render failed",
                client.aborted ? LogLevels.DEBUG : LogLevels.ERROR,
                {
                    reason,
                    stage,
                    error: String(error),
                },
            );
            throw failure;
        } finally {
            try {
                await context?.close();
            } catch (error) {
                this.logger.error(`Context cleanup failed: ${String(error)}`);
            } finally {
                if (context) metrics.contexts.dec();
                signal.removeEventListener("abort", closeBrowser);
                await closeBrowser();
                metrics.active.dec();
                stopTimer();
            }
        }
    }

    private observePage(page: Page, requests: Map<Request, number>) {
        page.on("console", (msg) => {
            this.logger.extraLogs(
                `Browser log: ${msg.text()}`,
                consoleLevels.get(msg.type()) ?? LogLevels.TRACE,
                {
                    location: msg.location(),
                    args: msg.args(),
                },
            );
        });
        page.on("request", (request) => {
            requests.set(request, performance.now());
        });
        const remove = (request: Request) => {
            requests.delete(request);
        };
        page.on("requestfinished", remove);
        page.on("requestfailed", remove);
    }

    private async setResourceBlocking(page: Page) {
        const { blockedTypes, blockUrls, blockUrlsRegex } = config;
        if (!blockedTypes.size && !blockUrls.length && !blockUrlsRegex.length)
            return;
        await page.route("**/*", async (route) => {
            const request = route.request();
            const type = request.resourceType();
            const url = request.url();
            if (
                blockedTypes.has(type) ||
                blockUrls.some((prefix) => url.startsWith(prefix)) ||
                blockUrlsRegex.some((regex) => regex.test(url))
            ) {
                metrics.blocked.inc({ type });
                this.logger.debug(`Blocked ${type}: ${url}`);
                await route.abort();
            } else {
                await route.continue();
            }
        });
    }
}
