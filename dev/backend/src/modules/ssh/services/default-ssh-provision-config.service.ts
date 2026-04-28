import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthType } from '../enums/auth-type.enum';

export interface DefaultSshProvisionConfig {
  enabled: boolean;
  host: string;
  port: number;
  operatorUsername: string;
  operatorAuthType: AuthType;
  operatorAuthValue: string;
  remoteUsernamePrefix: string;
  remoteHomeBase: string;
  remoteShell: string;
  passwordMode: 'random';
}

@Injectable()
export class DefaultSshProvisionConfigService {
  constructor(private readonly configService: ConfigService) {}

  isEnabled(): boolean {
    return this.configService.get<string>('DEFAULT_SSH_PROVISION_ENABLED', 'false') === 'true';
  }

  getConfig(): DefaultSshProvisionConfig {
    const enabled = this.isEnabled();
    const operatorAuthType = this.configService.get<AuthType>('DEFAULT_SSH_OPERATOR_AUTH_TYPE', AuthType.KEY);
    const passwordMode = this.configService.get<'random'>('DEFAULT_SSH_PASSWORD_MODE', 'random');

    const config: DefaultSshProvisionConfig = {
      enabled,
      host: this.configService.get<string>('DEFAULT_SSH_HOST', ''),
      port: parseInt(this.configService.get<string>('DEFAULT_SSH_PORT', '22'), 10),
      operatorUsername: this.configService.get<string>('DEFAULT_SSH_OPERATOR_USERNAME', ''),
      operatorAuthType,
      operatorAuthValue: this.configService.get<string>('DEFAULT_SSH_OPERATOR_AUTH_VALUE', ''),
      remoteUsernamePrefix: this.configService.get<string>('DEFAULT_SSH_REMOTE_USERNAME_PREFIX', 'higo_'),
      remoteHomeBase: this.configService.get<string>('DEFAULT_SSH_REMOTE_HOME_BASE', '/home'),
      remoteShell: this.configService.get<string>('DEFAULT_SSH_REMOTE_SHELL', '/bin/bash'),
      passwordMode,
    };

    if (!enabled) {
      return config;
    }

    if (!config.host || !config.operatorUsername || !config.operatorAuthValue) {
      throw new Error('DEFAULT_SSH provision is enabled but required operator/host configuration is missing');
    }

    if (!Number.isInteger(config.port) || config.port <= 0 || config.port > 65535) {
      throw new Error('DEFAULT_SSH_PORT is invalid');
    }

    if (config.operatorAuthType !== AuthType.PASSWORD && config.operatorAuthType !== AuthType.KEY) {
      throw new Error('DEFAULT_SSH_OPERATOR_AUTH_TYPE must be password or key');
    }

    if (passwordMode !== 'random') {
      throw new Error('DEFAULT_SSH_PASSWORD_MODE currently only supports random');
    }

    return config;
  }
}
