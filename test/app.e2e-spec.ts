import { once } from "node:events";
import { createServer } from "node:http";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import type { App } from "supertest/types.js";
import { AppModule } from "../src/app.module.js";

describe("Botview (e2e)", () => {
    let app: INestApplication<App>;
    let origin: string;
    const site = createServer((req, res) => {
        if (req.url === "/unreachable") {
            res.destroy();
            return;
        }
        const meta =
            req.url === "/missing"
                ? '<meta name="prerender-status" content="404">'
                : "";
        res.setHeader("Content-Type", "text/html");
        res.end(`<!DOCTYPE html><html><head>${meta}</head><body>
      <main></main><script>
        document.querySelector('main').textContent = window.prerender.userAgent + location.search;
      </script></body></html>`);
    });

    beforeAll(async () => {
        const module = await Test.createTestingModule({
            imports: [AppModule],
        }).compile();
        app = module.createNestApplication();
        await app.init();
        site.listen(0, "127.0.0.1");
        await once(site, "listening");
        const address = site.address();
        if (!address || typeof address === "string")
            throw new Error("Expected TCP address");
        origin = `http://127.0.0.1:${address.port}`;
    });

    afterAll(async () => {
        await site[Symbol.asyncDispose]();
        await app.close();
    });

    it("renders JavaScript with the original user agent and query", async () => {
        const response = await request(app.getHttpServer())
            .get(`/render/${origin}/page?foo=bar`)
            .set("User-Agent", "test-agent")
            .expect(200)
            .expect("Content-Type", "text/html; charset=utf-8");
        expect(response.text).toContain("<!DOCTYPE html>");
        expect(response.text).toContain("<main>test-agent?foo=bar</main>");
    }, 60000);

    it("rejects an empty URL", async () => {
        await request(app.getHttpServer()).get("/render/").expect(400);
    });

    it("returns 500 if navigation fails", async () => {
        await request(app.getHttpServer())
            .get(`/render/${origin}/unreachable`)
            .expect(500);
    }, 60000);

    it("returns the status specified by prerender-status", async () => {
        await request(app.getHttpServer())
            .get(`/render/${encodeURIComponent(`${origin}/missing`)}`)
            .expect(404)
            .expect(/<meta name="prerender-status" content="404">/);
    }, 60000);

    it("exposes Prometheus metrics", async () => {
        await request(app.getHttpServer())
            .get("/metrics")
            .expect(200)
            .expect("Content-Type", /text\/plain/)
            .expect(/process_cpu_user_seconds_total/);
    });
});
