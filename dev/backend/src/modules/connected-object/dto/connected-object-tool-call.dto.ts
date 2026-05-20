import { ApiProperty } from '@nestjs/swagger';
import { IsObject, IsString, MaxLength } from 'class-validator';

export class ConnectedObjectToolCallDto {
  @ApiProperty({ example: 'excel.write_cell' })
  @IsString()
  @MaxLength(120)
  toolName: string;

  @ApiProperty({ example: { cell: 'B2', value: 100 } })
  @IsObject()
  args: Record<string, unknown>;
}
