import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';

export class UpdateSessionMemoryEngineDto {
  @ApiPropertyOptional({ description: '是否启用自定义记忆引擎', example: true })
  @IsBoolean()
  @IsOptional()
  enabled?: boolean;

  @ApiPropertyOptional({
    description: '自定义记忆引擎 endpoint（http/https）',
    example: 'https://memory.example.com/higo/session-engine',
  })
  @IsString()
  @IsOptional()
  @MaxLength(1000)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true, require_tld: false })
  endpoint?: string;
}
