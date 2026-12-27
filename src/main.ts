import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";
import { JsonLogger } from "./services/json-logger.service.js";

async function bootstrap() {
    const app = await NestFactory.create(AppModule, {
        bufferLogs: true,
    });
    app.useLogger(app.get(JsonLogger));
    await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
