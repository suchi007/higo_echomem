import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class ReportConnectedObjectToolResultDto {
  @ApiProperty({ example: 'call_abc' })
  @IsString()
  @MaxLength(120)
  callId: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  ok: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  result?: unknown;

  @ApiPropertyOptional({ example: { message: 'invalid range' } })
  @IsObject()
  @IsOptional()
  error?: {
    message?: string;
  };

  @ApiPropertyOptional({ example: 'invalid range' })
  @IsString()
  @MaxLength(4000)
  @IsOptional()
  errorMessage?: string;
}
