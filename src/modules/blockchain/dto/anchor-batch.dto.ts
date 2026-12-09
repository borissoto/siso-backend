import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class AnchorHashDto {
  @IsString()
  @Matches(/^[a-f\d]{64}$/i)
  hash!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  hashAnterior?: string | null;

  @IsUUID()
  organizacionId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  entidad!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  entidadId!: string;
}

export class AnchorBatchDto {
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AnchorHashDto)
  hashes!: AnchorHashDto[];
}
