import {
    Module,
    type NestModule,
    type MiddlewareConsumer,
} from "@nestjs/common";
import { RenderController } from "./controllers/render-controller/render.controller.js";
import { RequestLoggerMiddleware } from "./middleware/RequestLoggerMiddleware.js";
import { MetricsController } from "./controllers/metrics/metrics.controller.js";
import { JsonLogger } from "./services/json-logger.service.js";
import { PrerenderService } from "./services/prerender.service.js";

@Module({
    controllers: [RenderController, MetricsController],
    providers: [JsonLogger, PrerenderService],
})
export class AppModule implements NestModule {
    configure(consumer: MiddlewareConsumer): void {
        consumer.apply(RequestLoggerMiddleware).forRoutes("{*path}");
    }
}
