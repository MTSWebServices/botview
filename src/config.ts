import { LogLevels } from "./log-levels.js";

function positiveInt(value: string, key: string, max = 2147483647): number {
    const n = Number(value);
    if (!/^\d+$/.test(value) || n < 1 || n > max) {
        throw new Error(`${key} must be an integer between 1 and ${max}`);
    }
    return n;
}

function parseLogLevel(value: string): LogLevels {
    for (const level of Object.values(LogLevels)) {
        if (
            typeof level === "number" &&
            (LogLevels[level] === value.toUpperCase() ||
                String(level) === value)
        ) {
            return level;
        }
    }
    throw new Error("Invalid BOTVIEW_LOG_LEVEL");
}

function parseWaitUntil(value: string) {
    switch (value) {
        case "load":
        case "domcontentloaded":
        case "networkidle":
        case "commit":
            return value;
        default:
            throw new Error("Invalid BOTVIEW_WAIT_UNTIL");
    }
}

function parseList<T>(
    key: string,
    value: string,
    parse: (entry: string) => T,
): T[] {
    return value
        .split(/[\s,]+/)
        .filter(Boolean)
        .map((entry, index) => {
            try {
                return parse(entry);
            } catch {
                // Entries may contain credentials. Never include the raw value or cause.
                throw new Error(`Invalid ${key} entry ${index + 1}`);
            }
        });
}

function parseAuth(entry: string) {
    const fields = entry.split(":").map(decodeURIComponent);
    const [address, username, password] = fields;
    if (fields.length !== 3 || !username || username.includes(":")) {
        throw new Error("Expected encoded URL, username and password");
    }
    const url = new URL(address);
    if (
        !/^https?:$/.test(url.protocol) ||
        url.username ||
        url.password ||
        url.hash
    ) {
        throw new Error("Expected an HTTP(S) URL prefix");
    }
    return {
        prefix: url.href,
        credentials: { origin: url.origin, username, password },
    };
}

export function loadConfig(env: NodeJS.ProcessEnv) {
    const flag = (key: string, fallback = true) => {
        const value = env[key]?.toLowerCase();
        if (value === undefined) return fallback;
        if (value !== "true" && value !== "false") {
            throw new Error(`${key} must be true or false`);
        }
        return value === "true";
    };
    const viewport = /^(\d+)x(\d+)$/i.exec(env.BOTVIEW_VIEWPORT ?? "360x640");
    if (!viewport) throw new Error("BOTVIEW_VIEWPORT must be WIDTHxHEIGHT");

    const blockedTypes = new Set<string>();
    if (flag("BOTVIEW_BLOCK_IMAGES")) blockedTypes.add("image");
    if (flag("BOTVIEW_BLOCK_STYLESHEETS")) blockedTypes.add("stylesheet");
    if (flag("BOTVIEW_BLOCK_FONTS")) blockedTypes.add("font");
    if (flag("BOTVIEW_BLOCK_MEDIA")) blockedTypes.add("media");

    return {
        port: positiveInt(env.PORT ?? "3000", "PORT", 65535),
        navTimeout: positiveInt(
            env.BOTVIEW_NAV_TIMEOUT ?? "30000",
            "BOTVIEW_NAV_TIMEOUT",
        ),
        defaultTimeout: positiveInt(
            env.BOTVIEW_DEFAULT_TIMEOUT ?? "15000",
            "BOTVIEW_DEFAULT_TIMEOUT",
        ),
        renderTimeout: positiveInt(
            env.BOTVIEW_RENDER_TIMEOUT ?? "60000",
            "BOTVIEW_RENDER_TIMEOUT",
        ),
        waitUntil: parseWaitUntil(env.BOTVIEW_WAIT_UNTIL ?? "networkidle"),
        viewport: {
            width: positiveInt(viewport[1], "BOTVIEW_VIEWPORT"),
            height: positiveInt(viewport[2], "BOTVIEW_VIEWPORT"),
        },
        chromiumSandbox: flag("BOTVIEW_CHROMIUM_SANDBOX", false),
        basicAuthParsed: parseList(
            "BOTVIEW_BASIC_AUTHS",
            env.BOTVIEW_BASIC_AUTHS ?? env.BASIC_AUTHS ?? "",
            parseAuth,
        ),
        blockedTypes,
        blockUrls: parseList(
            "BOTVIEW_BLOCK_URLS",
            env.BOTVIEW_BLOCK_URLS ??
                "https://an.yandex.ru, https://mc.yandex.ru",
            decodeURIComponent,
        ),
        blockUrlsRegex: parseList(
            "BOTVIEW_BLOCK_URLS_REGEX",
            env.BOTVIEW_BLOCK_URLS_REGEX ?? "",
            (entry) => new RegExp(decodeURIComponent(entry)),
        ),
        logLevel: parseLogLevel(env.BOTVIEW_LOG_LEVEL ?? "info"),
    };
}

export const config = loadConfig(process.env);
