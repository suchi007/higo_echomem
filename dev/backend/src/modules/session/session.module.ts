import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SessionController } from './session.controller';
import { MessageController } from './message.controller';
import { CapabilityController } from './capability.controller';
import { Session } from './entities/session.entity';
import { SessionMemoryEngine } from './entities/session-memory-engine.entity';
import { Message } from './entities/message.entity';
import { Section } from './entities/section.entity';
import { ToolContext } from './entities/tool-context.entity';
import { AiModule } from '../ai/ai.module';
import { SshModule } from '../ssh/ssh.module';
import { SettingsModule } from '../settings/settings.module';
import { ConnectedObjectModule } from '../connected-object/connected-object.module';
import { SshEnvironment } from '../ssh/entities/ssh-environment.entity';
import { sessionModuleExports, sessionModuleProviders } from './providers';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Session,
      SessionMemoryEngine,
      Message,
      Section,
      ToolContext,
      SshEnvironment,
    ]),
    AiModule,
    SshModule,
    SettingsModule,
    ConnectedObjectModule,
  ],
  controllers: [SessionController, MessageController, CapabilityController],
  providers: sessionModuleProviders,
  exports: sessionModuleExports,
})
export class SessionModule {}
