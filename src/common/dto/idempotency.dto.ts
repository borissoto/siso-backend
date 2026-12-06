import { IsString, MinLength } from 'class-validator';

export class IdempotencyDto {
  @IsString()
  @MinLength(8)
  idempotencyKey!: string;
}