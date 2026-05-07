import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class RegisterEmbeddedSessionToolDto {
  @ApiProperty({ description: '工具名称', example: 'excel.write_cell' })
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiProperty({ description: '工具描述', example: '写入单元格内容' })
  @IsString()
  @MaxLength(2000)
  description: string;

  @ApiPropertyOptional({
    description: '工具输入 schema',
    example: {
      type: 'object',
      properties: {
        sheet: { type: 'string' },
        cell: { type: 'string' },
        value: {},
      },
      required: ['sheet', 'cell', 'value'],
    },
  })
  @IsObject()
  @IsOptional()
  inputSchema?: Record<string, unknown>;
}
