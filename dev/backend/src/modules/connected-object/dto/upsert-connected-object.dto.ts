import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class UpsertConnectedObjectDto {
  @ApiProperty({ example: 'excel.sheet' })
  @IsString()
  @MaxLength(64)
  objectType: string;

  @ApiProperty({ example: 'excel:file:file_abc:sheet:Sheet1' })
  @IsString()
  @MaxLength(128)
  @Matches(/^[a-zA-Z0-9:_#./-]{1,128}$/)
  objectIdempotencyKey: string;

  @ApiPropertyOptional({ example: '销售报表-1月' })
  @IsString()
  @IsOptional()
  @MaxLength(255)
  displayName?: string;

  @ApiPropertyOptional({
    example: '可以读取和更新当前工作表中的单元格，并执行简单数据统计。',
    description: '连接对象能力的一句话说明，最大 150 字。',
  })
  @IsString()
  @IsOptional()
  @MaxLength(150)
  operationSummary?: string;

  @ApiPropertyOptional({ example: { fileId: 'file_abc' } })
  @IsObject()
  @IsOptional()
  metadata?: Record<string, unknown>;
}
