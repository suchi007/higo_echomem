import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ValidateNested } from 'class-validator';
import { ObjectRefDto } from './object-ref.dto';

export class UnregisterConnectedObjectDto {
  @ApiProperty({ type: ObjectRefDto })
  @ValidateNested()
  @Type(() => ObjectRefDto)
  objectRef: ObjectRefDto;
}
