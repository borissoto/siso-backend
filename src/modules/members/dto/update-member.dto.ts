import { IsNotEmpty, IsString, IsUUID, ValidateIf } from 'class-validator';

export class UpdateMemberDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  nivelId?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  rol?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  audioConsentimientoUrl?: string;
}
