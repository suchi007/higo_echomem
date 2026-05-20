import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';

export class ObjectRefDto {
  @ApiProperty({ example: 'excel.sheet' })
  @IsString()
  @MaxLength(64)
  objectType: string;

  @ApiProperty({ example: 'excel:file:file_abc:sheet:Sheet1' })
  @IsString()
  @MaxLength(128)
  @Matches(/^[a-zA-Z0-9:_#./-]{1,128}$/)
  objectIdempotencyKey: string;
}
