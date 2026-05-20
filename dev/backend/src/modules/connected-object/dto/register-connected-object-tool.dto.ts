import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class RegisterConnectedObjectToolDto {
  @ApiProperty({ example: 'excel.write_cell' })
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiProperty({ example: '写入单元格内容' })
  @IsString()
  @MaxLength(2000)
  description: string;

  @ApiPropertyOptional({
    example: {
      type: 'object',
      properties: {
        cell: { type: 'string' },
        value: {},
      },
      required: ['cell', 'value'],
    },
  })
  @IsObject()
  @IsOptional()
  inputSchema?: Record<string, unknown>;
}
