import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNumber, IsNotEmpty } from 'class-validator';

export class StopStreamingDto {
  @ApiProperty({ description: '上下文路径', example: '/' })
  @IsString()
  @IsNotEmpty()
  context_path: string;

  @ApiProperty({ description: '消息序号', example: 1 })
  @IsNumber()
  @IsNotEmpty()
  seq: number;
}
