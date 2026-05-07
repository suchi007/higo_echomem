import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class ReportEmbeddedToolResultDto {
  @ApiProperty({ description: '工具调用 ID', example: 'call_456' })
  @IsString()
  @MaxLength(120)
  callId: string;

  @ApiProperty({ description: '是否执行成功', example: true })
  @IsBoolean()
  ok: boolean;

  @ApiPropertyOptional({ description: '执行结果 payload' })
  @IsOptional()
  result?: unknown;

  @ApiPropertyOptional({ description: '错误对象', example: { message: 'invalid range' } })
  @IsObject()
  @IsOptional()
  error?: {
    message?: string;
  };

  @ApiPropertyOptional({ description: '错误文本', example: 'invalid range' })
  @IsString()
  @MaxLength(4000)
  @IsOptional()
  errorMessage?: string;
}
