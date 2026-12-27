import { Controller, Res, Get } from "@nestjs/common";
import type { Response } from "express";
import { register } from "../../metrics.js";

@Controller("metrics")
export class MetricsController {
    @Get()
    public async getMetrics(@Res() response: Response) {
        return response
            .set("Content-Type", register.contentType)
            .send(await register.metrics());
    }
}
