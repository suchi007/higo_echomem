import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { APP_GUARD } from '@nestjs/core';
import { AuthModule } from './modules/auth/auth.module';
import { SessionModule } from './modules/session/session.module';
import { AiModule } from './modules/ai/ai.module';
import { SshModule } from './modules/ssh/ssh.module';
import { SettingsModule } from './modules/settings/settings.module';
import { ConnectedObjectModule } from './modules/connected-object/connected-object.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { CsrfGuard } from './common/guards/csrf.guard';
import databaseConfig from './config/database.config';
import { AccessMappingGatewayMiddleware } from './modules/ssh/middlewares/access-mapping-gateway.middleware';

@Module({
  imports: [
    // 配置模块
    ConfigModule.forRoot({
      isGlobal: true,
      load: [databaseConfig],
      envFilePath: ['.env', '.env.local'],
    }),

    // 数据库模块
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const dbType = configService.get('database.type');
        
        if (dbType === 'sqlite') {
          return {
            type: 'sqlite',
            database: configService.get('database.database'),
            entities: [__dirname + '/**/*.entity{.ts,.js}'],
            synchronize: configService.get('database.synchronize'),
            logging: configService.get('database.logging'),
          };
        }
        
        return {
          type: 'mysql',
          host: configService.get('database.host'),
          port: configService.get('database.port'),
          username: configService.get('database.username'),
          password: configService.get('database.password'),
          database: configService.get('database.database'),
          entities: [__dirname + '/**/*.entity{.ts,.js}'],
          synchronize: false,
          logging: configService.get('database.logging'),
        };
      },
    }),

    // 业务模块
    AuthModule,
    SessionModule,
    AiModule,
    SshModule,
    SettingsModule,
    ConnectedObjectModule,
  ],
  providers: [
    AccessMappingGatewayMiddleware,
    // 全局 JWT 认证守卫
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: CsrfGuard,
    },
  ],
})
export class AppModule {}
