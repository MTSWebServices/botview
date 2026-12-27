import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { PrerenderService } from "../services/prerender.service.js";

@Controller("health")
export class HealthController {
    constructor(private readonly renderer: PrerenderService) {}

    @Get("live")
    live() {
        return { status: "ok" };
    }

    @Get("ready")
    async ready() {
        if (!(await this.renderer.isReady())) {
            throw new ServiceUnavailableException("Browser unavailable");
        }
        return { status: "ok" };
    }
}
