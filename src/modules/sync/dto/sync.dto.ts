import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsInt,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Max,
  MinLength,
  Min,
  ValidateNested,
} from 'class-validator';

export const SYNC_ENTITY_TYPES = ['ANUNCIO', 'DOCUMENTO', 'NOTICIA'] as const;
export const SYNC_OPERATIONS = ['CREATE', 'UPDATE', 'DELETE'] as const;

export class ChangeDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  operationId!: string;

  @IsIn(SYNC_ENTITY_TYPES)
  entityType!: (typeof SYNC_ENTITY_TYPES)[number];

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  entityId!: string;

  @IsIn(SYNC_OPERATIONS)
  operation!: (typeof SYNC_OPERATIONS)[number];

  @IsOptional()
  @IsObject()
  payload?: Record<string, unknown>;
}

export class DeltaSyncRequestDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  organizacionId!: string;

  @IsDateString()
  lastSyncTimestamp!: string;

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ChangeDto)
  changes!: ChangeDto[];
}

export class SyncChangesQueryDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  orgId!: string;

  @IsDateString()
  since!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  cursor?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}
