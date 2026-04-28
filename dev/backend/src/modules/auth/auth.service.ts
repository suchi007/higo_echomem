import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createHash, randomUUID } from 'crypto';
import { UserService } from './user.service';
import { User } from './entities/user.entity';
import { RefreshToken } from './entities/refresh-token.entity';

interface AccessTokenPayload {
  sub: string;
  username: string;
  tokenType: 'access';
}

interface RefreshTokenPayload {
  sub: string;
  username: string;
  tokenType: 'refresh';
  jti: string;
}

interface AuthResult {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    username: string;
    email: string;
    inviterUserId: string | null;
    inviterUsername: string | null;
  };
}

const REFRESH_FALLBACK_MAX_RECENT_KEYS = 10;
const REFRESH_FALLBACK_WINDOW_MS = 5 * 60 * 1000;

@Injectable()
export class AuthService {
  constructor(
    private userService: UserService,
    private jwtService: JwtService,
    private configService: ConfigService,
    @InjectRepository(RefreshToken)
    private refreshTokenRepository: Repository<RefreshToken>,
  ) {}

  private async buildAuthUser(user: User): Promise<AuthResult['user']> {
    let inviterUsername: string | null = null;
    if (user.inviterUserId) {
      const inviter = await this.userService.findById(user.inviterUserId);
      inviterUsername = inviter?.username || null;
    }

    return {
      id: user.id,
      username: user.username,
      email: user.email,
      inviterUserId: user.inviterUserId,
      inviterUsername,
    };
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private decodeExpiration(token: string): Date {
    const payload = this.jwtService.decode(token) as { exp?: number } | null;
    if (!payload?.exp) {
      throw new UnauthorizedException('无效的刷新令牌');
    }
    return new Date(payload.exp * 1000);
  }

  private async issueRefreshToken(user: User): Promise<{ token: string; jti: string; expiresAt: Date }> {
    const jti = randomUUID();
    const payload: RefreshTokenPayload = {
      sub: user.id,
      username: user.username,
      tokenType: 'refresh',
      jti,
    };

    const token = this.jwtService.sign(payload, {
      expiresIn: this.configService.get('JWT_EXPIRES_IN', '7d'),
    });

    const expiresAt = this.decodeExpiration(token);
    await this.refreshTokenRepository.save(
      this.refreshTokenRepository.create({
        userId: user.id,
        tokenJti: jti,
        tokenHash: this.hashToken(token),
        expiresAt,
        revokedAt: null,
        replacedByJti: null,
      }),
    );

    return { token, jti, expiresAt };
  }

  private async revokeRefreshToken(jti: string, replacedByJti?: string): Promise<void> {
    const existing = await this.refreshTokenRepository.findOne({ where: { tokenJti: jti } });
    if (!existing || existing.revokedAt) {
      return;
    }

    existing.revokedAt = new Date();
    existing.replacedByJti = replacedByJti || null;
    await this.refreshTokenRepository.save(existing);
  }

  private async canFallbackRefresh(stored: RefreshToken, providedTokenHash: string): Promise<boolean> {
    if (!stored.revokedAt) {
      return false;
    }

    // Only tolerate recently rotated tokens, never plain revoked (e.g. logout) tokens.
    if (!stored.replacedByJti) {
      return false;
    }

    if (stored.tokenHash !== providedTokenHash) {
      return false;
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      return false;
    }

    const revokedAtMs = stored.revokedAt.getTime();
    if (!Number.isFinite(revokedAtMs)) {
      return false;
    }

    if (Date.now() - revokedAtMs > REFRESH_FALLBACK_WINDOW_MS) {
      return false;
    }

    const recentTokens = await this.refreshTokenRepository.find({
      where: { userId: stored.userId },
      order: { updatedAt: 'DESC' },
      take: REFRESH_FALLBACK_MAX_RECENT_KEYS,
    });

    return recentTokens.some((item) => item.id === stored.id);
  }

  async login(user: User): Promise<AuthResult> {
    const payload: AccessTokenPayload = {
      sub: user.id,
      username: user.username,
      tokenType: 'access',
    };

    const accessToken = this.jwtService.sign(payload, {
      expiresIn: '2h',
    });

    const refreshTokenResult = await this.issueRefreshToken(user);
    const authUser = await this.buildAuthUser(user);

    return {
      accessToken,
      refreshToken: refreshTokenResult.token,
      user: authUser,
    };
  }

  async refreshToken(refreshToken: string): Promise<AuthResult> {
    try {
      const payload = this.jwtService.verify<RefreshTokenPayload>(refreshToken);
      if (payload.tokenType !== 'refresh' || !payload.jti) {
        throw new UnauthorizedException('无效的刷新令牌');
      }

      const stored = await this.refreshTokenRepository.findOne({
        where: { tokenJti: payload.jti, userId: payload.sub },
      });

      if (!stored) {
        throw new UnauthorizedException('无效的刷新令牌');
      }

      const tokenHash = this.hashToken(refreshToken);
      const isPrimaryValid =
        !stored.revokedAt &&
        stored.expiresAt.getTime() > Date.now() &&
        stored.tokenHash === tokenHash;

      let allowRefresh = isPrimaryValid;
      if (!allowRefresh) {
        allowRefresh = await this.canFallbackRefresh(stored, tokenHash);
      }

      if (!allowRefresh) {
        throw new UnauthorizedException('无效的刷新令牌');
      }

      const user = await this.userService.findById(payload.sub);

      if (!user) {
        throw new UnauthorizedException('用户不存在');
      }

      const next = await this.login(user);
      const nextPayload = this.jwtService.decode(next.refreshToken) as RefreshTokenPayload;
      await this.revokeRefreshToken(payload.jti, nextPayload?.jti);

      return next;
    } catch (error) {
      throw new UnauthorizedException('无效的刷新令牌');
    }
  }

  async logout(refreshToken: string): Promise<void> {
    try {
      const payload = this.jwtService.verify<RefreshTokenPayload>(refreshToken);
      if (payload.tokenType !== 'refresh' || !payload.jti) {
        return;
      }
      await this.revokeRefreshToken(payload.jti);
    } catch {
      // Invalid/expired refresh token is treated as already logged out.
    }
  }

  async authenticateAccessToken(accessToken: string): Promise<User | null> {
    try {
      const payload = this.jwtService.verify<AccessTokenPayload>(accessToken);
      if (payload.tokenType !== 'access') {
        return null;
      }

      return await this.userService.findById(payload.sub);
    } catch {
      return null;
    }
  }
}
