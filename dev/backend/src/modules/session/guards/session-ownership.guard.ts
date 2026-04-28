import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { SessionService } from '../session.service';
import { User } from '../../auth/entities/user.entity';

@Injectable()
export class SessionOwnershipGuard implements CanActivate {
  constructor(private readonly sessionService: SessionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const user = request.user as User | undefined;
    const sessionId = request.params?.sessionId;

    if (!sessionId) {
      return true;
    }

    if (!user?.id) {
      throw new UnauthorizedException('未登录');
    }

    await this.sessionService.findOne(user.id, sessionId);
    return true;
  }
}
