import {
  Controller,
  Post,
  Body,
  UnauthorizedException,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { randomBytes } from 'crypto';
import { AuthService } from './auth.service';
import { UserService } from './user.service';
import { RegistrationService } from './registration.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { Public } from '../../common/decorators/public.decorator';

function readCookies(request: Request, cookieName: string): string[] {
  const rawCookie = request.headers.cookie;
  if (!rawCookie) {
    return [];
  }

  return rawCookie
    .split(';')
    .map((item) => item.trim())
    .filter((item) => item.startsWith(`${cookieName}=`))
    .map((cookiePart) => {
      const value = cookiePart.slice(cookieName.length + 1);
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    })
    .filter(Boolean);
}

@ApiTags('认证')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly userService: UserService,
    private readonly registrationService: RegistrationService,
  ) {}

  private isSecureRequest(req: Request): boolean {
    const forwardedProto = req.headers['x-forwarded-proto'];
    if (typeof forwardedProto === 'string') {
      return forwardedProto.split(',')[0].trim() === 'https';
    }
    return req.secure || false;
  }

  private getCookieDomain(): string | undefined {
    const rawDomain = process.env.BASE_DOMAIN?.trim();
    if (!rawDomain) {
      return undefined;
    }

    const normalized = rawDomain.replace(/^\.+/, '');
    if (!normalized) {
      return undefined;
    }

    return `.${normalized}`;
  }

  private resolveCookieSameSite(req: Request, secure: boolean): 'lax' | 'none' {
    const configured = (process.env.AUTH_COOKIE_SAMESITE || '').trim().toLowerCase()
    if (configured === 'none' && secure) {
      return 'none'
    }
    if (configured === 'lax') {
      return 'lax'
    }

    // In modern browsers, embedded auth (third-party iframe) requires SameSite=None + Secure.
    // Request headers cannot reliably reveal top-level-site context, so default to None on HTTPS.
    return secure ? 'none' : 'lax'
  }

  private setAuthCookies(
    req: Request,
    res: Response,
    authData: { accessToken: string; refreshToken: string },
  ): void {
    const secure = this.isSecureRequest(req);
    const sameSite = this.resolveCookieSameSite(req, secure)
    const cookieDomain = this.getCookieDomain();
    const commonOptions = {
      secure,
      sameSite,
      path: '/',
      ...(cookieDomain ? { domain: cookieDomain } : {}),
    };

    res.cookie('access_token', authData.accessToken, {
      ...commonOptions,
      httpOnly: true,
      maxAge: 2 * 60 * 60 * 1000,
    });

    res.cookie('refresh_token', authData.refreshToken, {
      ...commonOptions,
      httpOnly: true,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    const csrfToken = randomBytes(24).toString('hex');
    res.cookie('csrf_token', csrfToken, {
      ...commonOptions,
      httpOnly: false,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  }

  private clearAuthCookies(req: Request, res: Response): void {
    const secure = this.isSecureRequest(req);
    const sameSite = this.resolveCookieSameSite(req, secure)
    const cookieDomain = this.getCookieDomain();
    const clearOptions = {
      path: '/',
      sameSite,
      secure,
      ...(cookieDomain ? { domain: cookieDomain } : {}),
    };
    res.clearCookie('access_token', clearOptions);
    res.clearCookie('refresh_token', clearOptions);
    res.clearCookie('csrf_token', clearOptions);
  }

  @Public()
  @Post('register')
  @ApiOperation({ summary: '用户注册' })
  async register(@Body() registerDto: RegisterDto) {
    const user = await this.registrationService.register(registerDto);
    return {
      id: user.id,
      username: user.username,
      email: user.email,
    };
  }

  @Public()
  @Post('login')
  @ApiOperation({ summary: '用户登录' })
  async login(
    @Body() loginDto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = await this.userService.validateUser(
      loginDto.username,
      loginDto.password,
    );

    if (!user) {
      throw new UnauthorizedException('用户名或密码错误');
    }

    const authData = await this.authService.login(user);
    this.setAuthCookies(req, res, authData);
    return {
      user: authData.user,
    };
  }

  @Public()
  @Post('refresh')
  @ApiOperation({ summary: '刷新 Token' })
  async refreshToken(
    @Body('refreshToken') refreshTokenFromBody: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const cookieCandidates = readCookies(req, 'refresh_token');
    const candidates = [
      ...cookieCandidates,
      ...(refreshTokenFromBody ? [refreshTokenFromBody] : []),
    ];

    if (candidates.length === 0) {
      throw new UnauthorizedException('无效的刷新令牌');
    }

    let authData:
      | {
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
      | null = null;

    for (const token of candidates) {
      try {
        authData = await this.authService.refreshToken(token);
        break;
      } catch {
        continue;
      }
    }

    if (!authData) {
      throw new UnauthorizedException('无效的刷新令牌');
    }

    this.setAuthCookies(req, res, authData);
    return {
      user: authData.user,
    };
  }

  @Public()
  @Post('logout')
  @ApiOperation({ summary: '用户登出' })
  async logout(
    @Body('refreshToken') refreshTokenFromBody: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const cookieCandidates = readCookies(req, 'refresh_token');
    const candidates = [
      ...cookieCandidates,
      ...(refreshTokenFromBody ? [refreshTokenFromBody] : []),
    ];

    for (const token of candidates) {
      await this.authService.logout(token);
    }

    this.clearAuthCookies(req, res);
    return { success: true };
  }
}
