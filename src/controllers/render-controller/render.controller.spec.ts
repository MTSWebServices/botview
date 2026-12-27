import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { EventEmitter } from "node:events";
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
        response = Object.assign(new EventEmitter(), {
            status,
            send,
            type: vi.fn().mockReturnThis(),
        }) as unknown as Response;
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
        render.mockResolvedValue({ statusCode: 200, pageContent });
        await controller.getRender(
            { url: `/render/${encodeURIComponent(target)}`, headers },
            response,
        );
        expect(render).toHaveBeenCalledWith(
            new URL(target),
            "test-agent",
            expect.any(AbortSignal),
        );
        expect(response.listenerCount("close")).toBe(0);
    });

    it.each([
        ["not-a-valid-url", BadRequestException],
        ["https://example.com/path?x=%ZZ", BadRequestException],
        ["ftp://example.com", ForbiddenException],
    ] as const)(
        "rejects %s before starting Chromium",
        async (target, error) => {
            await expect(
                controller.getRender(
                    { url: `/render/${target}`, headers },
                    response,
                ),
            ).rejects.toThrow(error);
            expect(render).not.toHaveBeenCalled();
        },
    );

    it("preserves encoded query components of a raw proxy URL and the returned status", async () => {
        const target = "https://example.com/a%2Fb?q=a%26b";
        render.mockResolvedValue({ statusCode: 404, pageContent });
        await controller.getRender(
            { url: `/render/${target}`, headers },
            response,
        );
        expect(render.mock.calls[0][0].href).toBe(target);
        expect(status).toHaveBeenCalledWith(404);
        expect(send).toHaveBeenCalledWith(pageContent);
    });

    it("cancels the render on disconnect and removes its listener on errors", async () => {
        render.mockImplementation(async (_url, _agent, signal) => {
            response.emit("close");
            signal.throwIfAborted();
            throw new Error("Not aborted");
        });
        await expect(
            controller.getRender(
                { url: "/render/https://example.com", headers },
                response,
            ),
        ).rejects.toMatchObject({ name: "AbortError" });
        expect(response.listenerCount("close")).toBe(0);
        expect(send).not.toHaveBeenCalled();
    });
});
