import { IsString, IsOptional, MaxLength, IsUUID } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateSessionDto {
  @ApiPropertyOptional({ description: '会话标题', example: '新会话' })
  @IsString()
  @IsOptional()
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional({ description: 'SSH 环境ID', example: 'uuid' })
  @IsUUID()
  @IsOptional()
  sshEnvironmentId?: string;

  @ApiPropertyOptional({
    description: '工作目录',
    example: '/home/developer/projects',
  })
  @IsString()
  @IsOptional()
  @MaxLength(500)
  workDirectory?: string;
}
