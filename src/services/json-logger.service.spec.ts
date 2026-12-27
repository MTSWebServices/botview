import { hostname } from "node:os";
import { config } from "../config.js";
import { LogLevels } from "../log-levels.js";
import { JsonLogger } from "./json-logger.service.js";

describe("JsonLogger", () => {
    const original = config.logLevel;
    afterEach(() => {
        config.logLevel = original;
        vi.restoreAllMocks();
    });

    it("filters below the configured level, including extra logs", () => {
        const output = vi.spyOn(console, "log").mockImplementation(() => {});
        config.logLevel = LogLevels.WARN;
        const logger = new JsonLogger();
        logger.trace("trace");
        logger.verbose("verbose");
        logger.debug("debug");
        logger.log("info");
        logger.extraLogs("browser", LogLevels.INFO);
        logger.warn("warning");
        logger.error("failure");
        logger.fatal("fatal");
        expect(
            output.mock.calls.map(([line]) => JSON.parse(line).level),
        ).toEqual([LogLevels.WARN, LogLevels.ERROR, LogLevels.FATAL]);
    });

    it("emits one JSON line with structured fields and service metadata", () => {
        const output = vi.spyOn(console, "log").mockImplementation(() => {});
        config.logLevel = LogLevels.INFO;
        const message = 'quoted "text"\nsecond line';
        new JsonLogger().extraLogs(message, LogLevels.INFO, {
            traceId: "abc",
            statusCode: 200,
        });
        expect(output).toHaveBeenCalledOnce();
        const [line] = output.mock.calls[0];
        expect(line).not.toContain("\n");
        expect(JSON.parse(line)).toEqual({
            message,
            traceId: "abc",
            statusCode: 200,
            service: "botview",
            hostname: hostname(),
            level: LogLevels.INFO,
            time: expect.any(Number),
        });
    });
});
