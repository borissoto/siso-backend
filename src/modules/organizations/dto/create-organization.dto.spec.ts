import { validate } from 'class-validator';
import { CreateOrganizationDto } from './create-organization.dto';

describe('CreateOrganizationDto', () => {
  it('requires a non-empty legal-personhood document URL', async () => {
    const input = Object.assign(new CreateOrganizationDto(), {
      nombre: 'Asociación',
      sigla: 'ASO',
      tipo: 'ASOCIACION',
      departamento: 'La Paz',
      municipio: 'La Paz',
      estatutoUrl: 'https://example.test/estatuto.pdf',
      reglamentoUrl: 'https://example.test/reglamento.pdf',
    });

    const errors = await validate(input);

    expect(errors.map((error) => error.property)).toContain('personeriaUrl');
  });
});
