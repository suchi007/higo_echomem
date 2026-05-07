import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpsertEmbeddedSessionDto {
  @ApiProperty({ description: '外部业务唯一键', example: 'excel-file-abc-001' })
  @IsString()
  @MaxLength(128)
  externalSessionKey: string;

  @ApiProperty({ description: '嵌入来源标识', example: 'office-excel-plugin' })
  @IsString()
  @MaxLength(64)
  embedSource: string;

  @ApiPropertyOptional({ description: '会话标题', example: 'Excel 助手' })
  @IsString()
  @IsOptional()
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional({
    description: '嵌入元数据',
    example: { fileId: 'abc' },
  })
  @IsObject()
  @IsOptional()
  metadata?: Record<string, unknown>;
}
