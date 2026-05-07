import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import type { IncomingMessage } from 'http';
import type { Socket } from 'net';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { AccessMappingGatewayMiddleware } from './modules/ssh/middlewares/access-mapping-gateway.middleware';

function validateRequiredEnvOrExit(): void {
  const raw = process.env.AI_MODEL_CONTEXT_WINDOW;
  const parsed = Number(raw);

  if (!raw || !Number.isFinite(parsed) || parsed <= 0) {
    console.error(
      '[FATAL] Missing or invalid AI_MODEL_CONTEXT_WINDOW. Please set a positive numeric value in environment before starting backend.',
    );
    process.exit(1);
  }
}

async function bootstrap() {
  validateRequiredEnvOrExit();

  const frontendBuildVersion = (process.env.FE_BUILD_VERSION || process.env.VITE_APP_VERSION || 'dev').trim() || 'dev';

  const app = await NestFactory.create(AppModule, {
    rawBody: true,
  });
  const accessMappingGatewayMiddleware = app.get(AccessMappingGatewayMiddleware);

  // Register mapping gateway middleware at the raw Express layer so it can
  // intercept mapped-domain requests even when Nest has no matching controller route.
  app.use((req: Request, res: Response, next: NextFunction) =>
    accessMappingGatewayMiddleware.use(req, res, next),
  );

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-FE-Version', frontendBuildVersion);
    next();
  });

  const rawServer = app.getHttpServer() as {
    on: (
      event: 'upgrade',
      listener: (req: IncomingMessage, socket: Socket, head: Buffer) => void,
    ) => void;
  };

  rawServer.on('upgrade', (req, socket, head) => {
    accessMappingGatewayMiddleware
      .handleUpgrade(req, socket, head)
      .catch(() => {
        if (!socket.destroyed) {
          socket.destroy();
        }
      });
  });

  // 全局前缀
  app.setGlobalPrefix('v1');

  // 全局异常过滤器
  app.useGlobalFilters(new HttpExceptionFilter());

  // CORS 配置
  const corsOrigins = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map((item) => item.trim()).filter(Boolean)
    : ['http://localhost:31010'];

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
    exposedHeaders: ['X-FE-Version'],
  });

  // 全局验证管道
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  // Swagger 文档
  const config = new DocumentBuilder()
    .setTitle('HIGO Office API')
    .setDescription('HIGO Office Backend API 文档')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api-docs', app, document);

  const port = process.env.PORT || 31020;
  await app.listen(port);

  console.log(`Backend service is running on: http://localhost:${port}`);
  console.log(`API documentation: http://localhost:${port}/api-docs`);
}

bootstrap();
