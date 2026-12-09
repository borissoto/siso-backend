import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateNewsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(40)
  tipo!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(240)
  titulo!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(50000)
  contenido!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  categoria!: string;

  @IsOptional()
  @IsBoolean()
  urgente?: boolean;
}

export class UpdateNewsDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(40)
  tipo?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(240)
  titulo?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50000)
  contenido?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  categoria?: string;

  @IsOptional()
  @IsBoolean()
  urgente?: boolean;
}

export class ListNewsDto {
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit = 20;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  tipo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  categoria?: string;

  @IsOptional()
  @IsUUID()
  organizacionId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  q?: string;
}

export class NewsReactionDto {
  @IsIn(['👍', '❤️', '👎'])
  tipo!: '👍' | '❤️' | '👎';
}

export class ReadBatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID(undefined, { each: true })
  noticiaIds!: string[];
}
