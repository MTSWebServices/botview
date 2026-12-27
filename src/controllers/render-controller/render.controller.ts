import {
    BadRequestException,
    Controller,
    Get,
    Header,
    Req,
    Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { PrerenderService } from "../../services/prerender.service.js";

@Controller("render")
export class RenderController {
    public constructor(private readonly prerenderService: PrerenderService) {}

    /**
     * http://localhost:3000/render/https://mts.ru/
     */
    @Get("{*url}")
    @Header("Content-Type", "text/html")
    public async getRender(
        @Req() request: Pick<Request, "url" | "headers">,
        @Res() response: Response,
    ): Promise<void> {
        const url = decodeURIComponent(request.url.slice("/render/".length));

        if (!url) {
            throw new BadRequestException("Parameter 'url' is required.");
        }

        const result = await this.prerenderService.render(url, request.headers);

        const statusCode = Number.parseInt(result.statusCode ?? "200");
        const validStatusCode = Number.isNaN(statusCode) ? 200 : statusCode;

        response.status(validStatusCode).send(result.pageContent);
    }
}
