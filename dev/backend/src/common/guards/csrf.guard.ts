import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

function parseCookieValue(request: Request, cookieName: string): string | null {
  const rawCookie = request.headers.cookie;
  if (!rawCookie) {
    return null;
  }

  const cookiePart = rawCookie
    .split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${cookieName}=`));

  if (!cookiePart) {
    return null;
  }

  const value = cookiePart.slice(cookieName.length + 1);
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const method = (request.method || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      return true;
    }

    const authHeader = request.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      return true;
    }

    const accessTokenCookie = parseCookieValue(request, 'access_token');
    if (!accessTokenCookie) {
      return true;
    }

    const csrfCookie = parseCookieValue(request, 'csrf_token');
    const csrfHeader = request.headers['x-csrf-token'];
    const csrfHeaderValue =
      typeof csrfHeader === 'string'
        ? csrfHeader
        : Array.isArray(csrfHeader)
          ? csrfHeader[0]
          : null;

    if (!csrfCookie || !csrfHeaderValue || csrfCookie !== csrfHeaderValue) {
      throw new ForbiddenException('CSRF 校验失败');
    }

    return true;
  }
}
