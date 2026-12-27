import { loadConfig } from "./config.js";
import { LogLevels } from "./log-levels.js";

describe("loadConfig", () => {
    it("applies defaults without mutating the environment", () => {
        const env = {};
        expect(loadConfig(env)).toMatchObject({
            port: 3000,
            navTimeout: 30000,
            defaultTimeout: 15000,
            renderTimeout: 60000,
            viewport: { width: 360, height: 640 },
            waitUntil: "networkidle",
            logLevel: LogLevels.INFO,
            blockedTypes: new Set(["image", "stylesheet", "font", "media"]),
        });
        expect(env).toEqual({});
    });

    it("decodes auth fields individually, including port and password separators", () => {
        const entry = ["https://site.test:8443/path", "a b", "a:b,c%"]
            .map(encodeURIComponent)
            .join(":");
        const auth = loadConfig({
            BOTVIEW_BASIC_AUTHS: ` ${entry}, http%3A%2F%2Fother.test:user:pw `,
        }).basicAuthParsed;
        expect(auth).toHaveLength(2);
        expect(auth[0]).toEqual({
            prefix: "https://site.test:8443/path",
            credentials: {
                origin: "https://site.test:8443",
                username: "a b",
                password: "a:b,c%",
            },
        });
        expect(loadConfig({ BASIC_AUTHS: entry }).basicAuthParsed).toEqual([
            auth[0],
        ]);
    });

    it("reports invalid credentials without including secrets", () => {
        expect(() =>
            loadConfig({
                BOTVIEW_BASIC_AUTHS: "https://site.test:user:private",
            }),
        ).toThrow(/^Invalid BOTVIEW_BASIC_AUTHS entry 1$/);
    });

    it("supports empty lists, numeric log levels and encoded regexes", () => {
        const config = loadConfig({
            BOTVIEW_BLOCK_URLS: "",
            BOTVIEW_BLOCK_URLS_REGEX: " , a%2Cb, ",
            BOTVIEW_LOG_LEVEL: "40",
            BOTVIEW_BLOCK_IMAGES: "false",
        });
        expect(config.blockUrls).toEqual([]);
        expect(config.blockUrlsRegex).toEqual([/a,b/]);
        expect(config.blockedTypes.has("image")).toBe(false);
        expect(config.logLevel).toBe(LogLevels.WARN);
    });

    it.each([
        ["BOTVIEW_VIEWPORT", "bad"],
        ["BOTVIEW_VIEWPORT", "0x10"],
        ["BOTVIEW_LOG_LEVEL", "other"],
        ["BOTVIEW_WAIT_UNTIL", "ready"],
        ["BOTVIEW_BLOCK_FONTS", "yes"],
        ["BOTVIEW_NAV_TIMEOUT", "NaN"],
        ["BOTVIEW_DEFAULT_TIMEOUT", "-1"],
        ["BOTVIEW_RENDER_TIMEOUT", "2147483648"],
        ["BOTVIEW_BLOCK_URLS_REGEX", "["],
        ["BOTVIEW_BLOCK_URLS", "%xx"],
        ["BOTVIEW_BASIC_AUTHS", "invalid:user:pw"],
        ["PORT", "65536"],
    ])("rejects %s=%s", (key, value) => {
        expect(() => loadConfig({ [key]: value })).toThrow(key);
    });
});
