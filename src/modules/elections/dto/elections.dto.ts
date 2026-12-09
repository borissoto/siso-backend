import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateElectionDto {
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  nombre!: string;

  @IsOptional()
  @IsDateString()
  fechaInicio?: string;
}

export class CreateConvocationDto {
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  titulo!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  candidatos!: string[];

  @IsOptional()
  @IsDateString()
  fechaLimite?: string;
}

export class OpenElectionTableDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  nombre!: string;

  @IsOptional()
  @IsUUID()
  nivelId?: string;
}

export class CastVoteDto {
  @IsUUID()
  mesaId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  candidatoId!: string;
}

export class CloseElectionDto {
  @IsOptional()
  @IsUUID()
  nivelId?: string;
}
