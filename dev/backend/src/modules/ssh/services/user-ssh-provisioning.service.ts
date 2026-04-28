import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { SshEnvironment } from '../entities/ssh-environment.entity';
import { EncryptionService } from '../../../common/services/encryption.service';
import { AuthType } from '../enums/auth-type.enum';
import { DefaultSshProvisionConfigService } from './default-ssh-provision-config.service';
import { RemoteUsernameGeneratorService } from './remote-username-generator.service';
import { RemoteUserProvisionerService } from './remote-user-provisioner.service';

@Injectable()
export class UserSshProvisioningService {
  private readonly logger = new Logger(UserSshProvisioningService.name);

  constructor(
    @InjectRepository(SshEnvironment)
    private readonly sshEnvironmentRepository: Repository<SshEnvironment>,
    private readonly encryptionService: EncryptionService,
    private readonly configService: DefaultSshProvisionConfigService,
    private readonly usernameGenerator: RemoteUsernameGeneratorService,
    private readonly remoteUserProvisioner: RemoteUserProvisionerService,
  ) {}

  scheduleProvisionForUser(user: User): void {
    if (!this.configService.isEnabled()) {
      return;
    }

    void this.provisionDefaultEnvironmentForUser(user).catch((error: Error) => {
      this.logger.error(`Failed to provision default SSH environment for user ${user.id}: ${error.message}`);
    });
  }

  async provisionDefaultEnvironmentForUser(user: User): Promise<void> {
    const config = this.configService.getConfig();
    const remoteUsername = this.usernameGenerator.generate(user, config.remoteUsernamePrefix);
    const pendingEnv = await this.ensurePendingEnvironment(user, remoteUsername, config.host, config.port);

    try {
      const provisionResult = await this.remoteUserProvisioner.ensureUserExists(remoteUsername);
      pendingEnv.host = config.host;
      pendingEnv.port = config.port;
      pendingEnv.username = remoteUsername;
      pendingEnv.authType = AuthType.PASSWORD;
      pendingEnv.authValue = this.encryptionService.encrypt(provisionResult.generatedPassword);
      pendingEnv.provisionStatus = 'ready';
      pendingEnv.provisionError = null;
      pendingEnv.remoteHomeDirectory = provisionResult.homeDirectory;
      await this.sshEnvironmentRepository.save(pendingEnv);
      this.logger.log(`Provisioned default SSH environment ${pendingEnv.id} for user ${user.id}`);
    } catch (error) {
      pendingEnv.provisionStatus = 'failed';
      pendingEnv.provisionError = error instanceof Error ? error.message : String(error);
      await this.sshEnvironmentRepository.save(pendingEnv);
      throw error;
    }
  }

  private async ensurePendingEnvironment(
    user: User,
    remoteUsername: string,
    host: string,
    port: number,
  ): Promise<SshEnvironment> {
    const existing = await this.sshEnvironmentRepository.findOne({
      where: {
        ownerUserId: user.id,
        isDefault: true,
      },
    });

    if (existing) {
      existing.name = existing.name || `${user.username} 默认 SSH`;
      existing.host = host;
      existing.port = port;
      existing.username = remoteUsername;
      existing.sourceType = 'auto_provisioned';
      existing.provisionStatus = 'pending';
      existing.provisionError = null;
      return this.sshEnvironmentRepository.save(existing);
    }

    const created = this.sshEnvironmentRepository.create({
      name: `${user.username} 默认 SSH`,
      networkEnvironmentId: null,
      host,
      port,
      username: remoteUsername,
      authType: AuthType.PASSWORD,
      authValue: this.encryptionService.encrypt('pending'),
      ownerUserId: user.id,
      sourceType: 'auto_provisioned',
      isDefault: true,
      provisionStatus: 'pending',
      provisionError: null,
      remoteHomeDirectory: null,
    });

    return this.sshEnvironmentRepository.save(created);
  }
}
