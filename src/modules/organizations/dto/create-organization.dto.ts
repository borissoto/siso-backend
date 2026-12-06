import { IsIn, IsNotEmpty, IsString, ValidateIf } from 'class-validator';

export class CreateOrganizationDto {
  @IsString()
  @IsNotEmpty()
  nombre!: string;

  @IsString()
  @IsNotEmpty()
  sigla!: string;

  @IsString()
  @IsNotEmpty()
  tipo!: string;

  @IsString()
  @IsNotEmpty()
  departamento!: string;

  @IsString()
  @IsNotEmpty()
  municipio!: string;

  @IsString()
  @IsNotEmpty()
  personeriaUrl!: string;

  @IsString()
  @IsNotEmpty()
  estatutoUrl!: string;

  @IsString()
  @IsNotEmpty()
  reglamentoUrl!: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['BORRADOR', 'ACTIVA'])
  estado?: 'BORRADOR' | 'ACTIVA';
}
