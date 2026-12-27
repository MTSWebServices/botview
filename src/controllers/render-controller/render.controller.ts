import {
    BadRequestException,
    Controller,
    Get,
    ForbiddenException,
    Req,
    Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { PrerenderService } from "../../services/prerender.service.js";

@Controller("render")
export class RenderController {
    public constructor(private readonly prerenderService: PrerenderService) {}

    @Get("{*url}")
    public async getRender(
        @Req() request: Pick<Request, "url" | "headers">,
        @Res() response: Response,
    ): Promise<void> {
        const raw = request.url.slice("/render/".length);
        if (!raw) {
            throw new BadRequestException("Parameter 'url' is required.");
        }
        let url: URL;
        try {
            // Raw URLs from proxies already contain encoded path/query components.
            const decoded = decodeURIComponent(raw);
            url = new URL(/^https?:\/\//i.test(raw) ? raw : decoded);
        } catch {
            throw new BadRequestException("Invalid URL");
        }
        if (!/^https?:$/.test(url.protocol)) {
            throw new ForbiddenException("Only HTTP(S) URLs are allowed");
        }
        const client = new AbortController();
        const cancel = () => client.abort();
        response.once("close", cancel);
        try {
            const result = await this.prerenderService.render(
                url,
                request.headers["user-agent"],
                client.signal,
            );
            if (result.location) response.location(result.location);
            response
                .status(result.statusCode)
                .type("html")
                .send(result.pageContent);
        } finally {
            response.off("close", cancel);
        }
    }
}
