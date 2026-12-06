import { IsNotEmpty, IsString } from 'class-validator';

export class RejectDeathDto {
  @IsString()
  @IsNotEmpty()
  motivo!: string;
}
