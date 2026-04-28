import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { User } from '../../auth/entities/user.entity';

@Injectable()
export class RemoteUsernameGeneratorService {
  private static readonly MAX_USERNAME_LENGTH = 32;

  generate(user: User, prefix: string): string {
    const normalizedPrefix = this.normalize(prefix || 'higo_');
    const normalizedUsername = this.normalize(user.username || user.email || 'user');
    const hash = createHash('sha1').update(user.id).digest('hex').slice(0, 6);
    const availableLength = Math.max(1, RemoteUsernameGeneratorService.MAX_USERNAME_LENGTH - normalizedPrefix.length - hash.length - 1);
    const truncatedBase = normalizedUsername.slice(0, availableLength);
    return `${normalizedPrefix}${truncatedBase}_${hash}`.slice(0, RemoteUsernameGeneratorService.MAX_USERNAME_LENGTH);
  }

  private normalize(value: string): string {
    return value
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '');
  }
}
