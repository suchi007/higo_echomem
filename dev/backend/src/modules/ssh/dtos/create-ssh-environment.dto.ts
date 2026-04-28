import { IsString, IsNumber, IsOptional, IsEnum, Min, Max } from 'class-validator';
import { AuthType } from '../enums/auth-type.enum';

export class CreateSshEnvironmentDto {
  @IsString()
  name: string;

  @IsString()
  @IsOptional()
  networkEnvironmentId?: string;

  @IsString()
  host: string;

  @IsNumber()
  @Min(1)
  @Max(65535)
  @IsOptional()
  port?: number = 22;

  @IsString()
  username: string;

  @IsEnum(AuthType)
  authType: AuthType;

  @IsString()
  authValue: string;
}
