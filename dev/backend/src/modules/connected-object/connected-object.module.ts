import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConnectedObjectController } from './connected-object.controller';
import { ConnectedObjectService } from './connected-object.service';
import { ConnectedObject } from './entities/connected-object.entity';
import { ConnectedObjectToolBinding } from './entities/connected-object-tool-binding.entity';
import { ConnectedToolDefinition } from './entities/connected-tool-definition.entity';
import { ConnectedObjectToolCallResult } from './entities/connected-object-tool-call-result.entity';
import { ConnectedObjectInvocationHubService } from './connected-object-invocation-hub.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ConnectedObject,
      ConnectedObjectToolBinding,
      ConnectedToolDefinition,
      ConnectedObjectToolCallResult,
    ]),
  ],
  controllers: [ConnectedObjectController],
  providers: [ConnectedObjectService, ConnectedObjectInvocationHubService],
  exports: [ConnectedObjectService, ConnectedObjectInvocationHubService],
})
export class ConnectedObjectModule {}
