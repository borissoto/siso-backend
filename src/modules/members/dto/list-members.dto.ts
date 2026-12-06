import { EstadoVida } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsUUID, Max, Min, ValidateIf } from 'class-validator';

export class ListMembersDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  cursor?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(EstadoVida)
  estadoVida: EstadoVida = EstadoVida.ACTIVO;
}
