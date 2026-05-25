import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUrl, MaxLength } from 'class-validator';

export class TestSessionMemoryEngineDto {
  @ApiProperty({
    description: '自定义记忆引擎 endpoint（http/https）',
    example: 'https://memory.example.com/higo/session-engine',
  })
  @IsString()
  @MaxLength(1000)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true, require_tld: false })
  endpoint: string;
}
