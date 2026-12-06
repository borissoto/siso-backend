import { IsNotEmpty, IsString, IsUUID } from 'class-validator';

export class CreateMemberDto {
  @IsString()
  @IsNotEmpty()
  ci!: string;

  @IsUUID()
  nivelId!: string;

  @IsString()
  @IsNotEmpty()
  rol!: string;

  @IsString()
  @IsNotEmpty()
  audioConsentimientoUrl!: string;
}
