import { Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { SSHConnection } from './ssh-connection';
import { DefaultSshProvisionConfigService } from './default-ssh-provision-config.service';

export interface RemoteUserProvisionResult {
  created: boolean;
  remoteUsername: string;
  homeDirectory: string;
  generatedPassword: string;
}

@Injectable()
export class RemoteUserProvisionerService {
  constructor(
    private readonly configService: DefaultSshProvisionConfigService,
  ) {}

  async ensureUserExists(remoteUsername: string): Promise<RemoteUserProvisionResult> {
    const config = this.configService.getConfig();
    const ssh = new SSHConnection({
      host: config.host,
      port: config.port,
      username: config.operatorUsername,
      authType: config.operatorAuthType,
      authValue: config.operatorAuthValue,
    });

    const quotedUser = this.quoteShellArg(remoteUsername);
    const homeDirectory = `${config.remoteHomeBase.replace(/\/$/, '')}/${remoteUsername}`;
    const quotedHome = this.quoteShellArg(homeDirectory);
    const quotedShell = this.quoteShellArg(config.remoteShell);
    const generatedPassword = this.generatePassword();
    let created = false;

    try {
      await ssh.connect();
      const existsResult = await ssh.exec(`id -u ${quotedUser} >/dev/null 2>&1`, 30000);

      if (existsResult.code !== 0) {
        const createResult = await ssh.exec(
          `useradd -m -d ${quotedHome} -s ${quotedShell} ${quotedUser}`,
          30000,
        );
        if (createResult.code !== 0) {
          throw new Error(createResult.stderr || `Failed to create remote user ${remoteUsername}`);
        }
        created = true;
      }

      const passwordResult = await ssh.exec(
        `printf '%s:%s\\n' ${quotedUser} ${this.quoteShellArg(generatedPassword)} | chpasswd`,
        30000,
      );
      if (passwordResult.code !== 0) {
        throw new Error(passwordResult.stderr || `Failed to set password for remote user ${remoteUsername}`);
      }

      const directoryResult = await ssh.exec(
        `mkdir -p ${quotedHome} && chown ${quotedUser}:${quotedUser} ${quotedHome}`,
        30000,
      );
      if (directoryResult.code !== 0) {
        throw new Error(directoryResult.stderr || `Failed to initialize home directory for ${remoteUsername}`);
      }

      return {
        created,
        remoteUsername,
        homeDirectory,
        generatedPassword,
      };
    } finally {
      await ssh.disconnect().catch(() => undefined);
    }
  }

  private generatePassword(): string {
    return randomBytes(18).toString('base64url');
  }

  private quoteShellArg(value: string): string {
    return `'${value.replace(/'/g, `'"'"'`)}'`;
  }
}
