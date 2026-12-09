import { IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';

export class CreateLevelDto {
  @IsUUID()
  padreId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  nombreLocal!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  tipo!: string;
}
