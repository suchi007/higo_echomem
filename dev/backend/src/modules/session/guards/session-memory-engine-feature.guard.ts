import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';

@Injectable()
export class SessionMemoryEngineFeatureGuard implements CanActivate {
  canActivate(_context: ExecutionContext): boolean {
    const raw = String(process.env.SESSION_MEMORY_ENGINE_SETTINGS_ENABLED || 'false').trim().toLowerCase();
    const enabled = raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';

    if (!enabled) {
      throw new NotFoundException('Not Found');
    }

    return true;
  }
}
