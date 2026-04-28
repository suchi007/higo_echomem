import { IsString, IsNumber, IsOptional, Matches, Min, Max, Length } from 'class-validator';

export class CreateAccessMappingDto {
  @IsOptional()
  @IsString()
  @Length(2, 32)
  @Matches(/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/, {
    message: 'label must be 2-32 chars with lowercase letters, digits, and hyphens',
  })
  label?: string;

  @IsNumber()
  @Min(1)
  @Max(65535)
  targetPort: number;
}
