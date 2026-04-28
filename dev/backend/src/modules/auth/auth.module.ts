import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { UserService } from './user.service';
import { RegistrationService } from './registration.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { User } from './entities/user.entity';
import { RefreshToken } from './entities/refresh-token.entity';
import { InviteCode } from './entities/invite-code.entity';
import { SshModule } from '../ssh/ssh.module';
import { InviteCodeController } from './invite-code.controller';
import { InviteCodeService } from './invite-code.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, RefreshToken, InviteCode]),
    PassportModule,
    SshModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
        signOptions: {
          expiresIn: '2h',
        },
      }),
    }),
  ],
  controllers: [AuthController, InviteCodeController],
  providers: [AuthService, UserService, RegistrationService, JwtStrategy, InviteCodeService],
  exports: [AuthService, UserService, RegistrationService, InviteCodeService],
})
export class AuthModule {}
