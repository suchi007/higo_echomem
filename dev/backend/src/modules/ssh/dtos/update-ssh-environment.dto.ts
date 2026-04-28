import { PartialType } from '@nestjs/swagger';
import { CreateSshEnvironmentDto } from './create-ssh-environment.dto';

export class UpdateSshEnvironmentDto extends PartialType(CreateSshEnvironmentDto) {}
