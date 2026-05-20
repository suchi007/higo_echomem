import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SshEnvironment } from './entities/ssh-environment.entity';
import { AccessMapping } from './entities/access-mapping.entity';
import { NetworkEnvironment } from './entities/network-environment.entity';
import { SshEnvironmentController } from './controllers/ssh-environment.controller';
import { AccessMappingController } from './controllers/access-mapping.controller';
import { SshEnvironmentService } from './services/ssh-environment.service';
import { AccessMappingService } from './services/access-mapping.service';
import { SshConnectionPoolService } from './services/ssh-connection-pool.service';
import { DefaultSshProvisionConfigService } from './services/default-ssh-provision-config.service';
import { RemoteUsernameGeneratorService } from './services/remote-username-generator.service';
import { RemoteUserProvisionerService } from './services/remote-user-provisioner.service';
import { UserSshProvisioningService } from './services/user-ssh-provisioning.service';
import { EncryptionService } from '../../common/services/encryption.service';
import { SshCapabilityMappingService } from './services/ssh-capability-mapping.service';
import { SshCapabilityExecutionAuthService } from './services/ssh-capability-execution-auth.service';
import { SshCapabilityAuthBinding } from './entities/ssh-capability-auth-binding.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SshEnvironment,
      AccessMapping,
      NetworkEnvironment,
      SshCapabilityAuthBinding,
    ]),
  ],
  controllers: [SshEnvironmentController, AccessMappingController],
  providers: [
    SshEnvironmentService,
    AccessMappingService,
    SshConnectionPoolService,
    DefaultSshProvisionConfigService,
    RemoteUsernameGeneratorService,
    RemoteUserProvisionerService,
    UserSshProvisioningService,
    EncryptionService,
    SshCapabilityMappingService,
    SshCapabilityExecutionAuthService,
  ],
  exports: [
    SshConnectionPoolService,
    SshEnvironmentService,
    UserSshProvisioningService,
    DefaultSshProvisionConfigService,
    AccessMappingService,
    SshCapabilityMappingService,
    SshCapabilityExecutionAuthService,
  ],
})
export class SshModule {}
