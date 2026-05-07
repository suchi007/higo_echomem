import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsNotEmpty } from 'class-validator';

export class StopStreamingDto {
  @ApiProperty({ description: '消息序号', example: 1 })
  @IsNumber()
  @IsNotEmpty()
  seq: number;
}
