import { IsString, MaxLength } from 'class-validator';

export class UpdateUserGlobalPromptDto {
  @IsString()
  @MaxLength(8000)
  content: string;
}