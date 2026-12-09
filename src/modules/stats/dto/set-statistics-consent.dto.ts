import { NivelAgregacionEstadistica } from '@prisma/client';
import { IsBoolean, IsEnum } from 'class-validator';

export class SetStatisticsConsentDto {
  @IsBoolean()
  comparte!: boolean;

  @IsEnum(NivelAgregacionEstadistica)
  nivelAgregacion!: NivelAgregacionEstadistica;
}
