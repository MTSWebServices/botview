import { BadRequestException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { Response } from "express";
import { PrerenderService } from "../../services/prerender.service.js";
import { RenderController } from "./render.controller.js";

describe("RenderController", () => {
    let controller: RenderController;
    let response: Response;
    const render = vi.fn<PrerenderService["render"]>();
    const status = vi.fn().mockReturnThis();
    const send = vi.fn().mockReturnThis();
    const headers = { "user-agent": "test-agent" };
    const pageContent = "<html><body>Test Content</body></html>";

    beforeEach(async () => {
        render.mockReset();
        status.mockClear();
        send.mockClear();
        response = { status, send } as unknown as Response;
        const module = await Test.createTestingModule({
            controllers: [RenderController],
            providers: [{ provide: PrerenderService, useValue: { render } }],
        }).compile();
        controller = module.get(RenderController);
    });

    it.each(["/render/", "/render"])(
        "rejects a missing URL at %s",
        async (url) => {
            const result = controller.getRender({ url, headers }, response);
            await expect(result).rejects.toThrow(BadRequestException);
            await expect(result).rejects.toThrow(
                "Parameter 'url' is required.",
            );
            expect(render).not.toHaveBeenCalled();
        },
    );

    it("decodes the target URL and passes the request headers", async () => {
        const target = "https://example.com/path with spaces";
        render.mockResolvedValue({ statusCode: "200", pageContent });
        await controller.getRender(
            { url: `/render/${encodeURIComponent(target)}`, headers },
            response,
        );
        expect(render).toHaveBeenCalledWith(target, headers);
    });

    it.each([
        ["not-a-valid-url", "Invalid URL"],
        ["https://example.com", "Navigation timeout"],
    ])("propagates errors for %s", async (target, message) => {
        render.mockRejectedValue(new Error(message));
        await expect(
            controller.getRender(
                { url: `/render/${target}`, headers },
                response,
            ),
        ).rejects.toThrow(message);
    });

    it.each([
        ["200", 200],
        [null, 200],
        ["invalid", 200],
        ["404", 404],
    ] as const)(
        "renders HTML for status %s with HTTP %i",
        async (statusCode, expected) => {
            render.mockResolvedValue({ statusCode, pageContent });
            await controller.getRender(
                { url: "/render/https://example.com", headers },
                response,
            );
            expect(render).toHaveBeenCalledWith("https://example.com", headers);
            expect(status).toHaveBeenCalledWith(expected);
            expect(send).toHaveBeenCalledWith(pageContent);
        },
    );
});
