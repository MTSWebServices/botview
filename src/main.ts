import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";
import { config } from "./config.js";
import { JsonLogger } from "./services/json-logger.service.js";

async function bootstrap() {
    const app = await NestFactory.create(AppModule, {
        bufferLogs: true,
    });
    app.useLogger(app.get(JsonLogger));
    app.enableShutdownHooks();
    await app.listen(config.port);
}
await bootstrap();
