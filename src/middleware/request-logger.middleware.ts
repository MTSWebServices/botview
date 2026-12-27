import { Injectable, type NestMiddleware } from "@nestjs/common";

import type { Request, Response, NextFunction } from "express";
import { JsonLogger } from "../services/json-logger.service.js";
import { LogLevels } from "../log-levels.js";
import { metrics } from "../metrics.js";

@Injectable()
export class RequestLoggerMiddleware implements NestMiddleware {
    constructor(private readonly logger: JsonLogger) {}

    use(request: Request, response: Response, next: NextFunction): void {
        const { ip, method, originalUrl, query } = request;
        const userAgent = request.get("user-agent") || "not set";
        const startTime = performance.now();
        const traceId = request.get("x-trace-id") || void 0;
        const realIp = request.get("x-real-ip") || void 0;

        response.on("close", () => {
            const statusCode = response.writableFinished
                ? response.statusCode
                : 499;
            if (/^\/render(?:[/?]|$)/i.test(originalUrl)) {
                metrics.requests.inc({ status: String(statusCode) });
            }
            const contentLength = response.get("content-length");

            let level = LogLevels.WARN;
            if (200 <= statusCode && statusCode < 300) {
                level = LogLevels.INFO;
            } else if (500 <= statusCode && statusCode < 600) {
                level = LogLevels.ERROR;
            }

            this.logger.extraLogs("Request", level, {
                method: method,
                url: originalUrl,
                query: query,
                statusCode: statusCode,
                contentLength: contentLength,
                userAgent: userAgent,
                userIp: realIp || ip,
                processTime: performance.now() - startTime,
                traceId: traceId,
            });
        });

        next();
    }
}
