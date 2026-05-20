import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsNumber, IsOptional, ValidateNested } from 'class-validator';
import { ObjectRefDto } from './object-ref.dto';

export class HeartbeatConnectedObjectDto {
  @ApiProperty({ type: ObjectRefDto })
  @ValidateNested()
  @Type(() => ObjectRefDto)
  objectRef: ObjectRefDto;

  @ApiProperty({ required: false })
  @IsNumber()
  @IsOptional()
  ts?: number;
}
