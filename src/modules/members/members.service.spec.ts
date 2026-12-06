import 'reflect-metadata';
import { PrismaService } from '../../database/prisma.service';
import { ListMembersDto } from './dto/list-members.dto';
import { MembersService } from './members.service';

describe('MembersService', () => {
  const prisma = {
    miembro: { findMany: jest.fn() },
  };
  let service: MembersService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new MembersService(prisma as unknown as PrismaService);
  });

  it('uses a stable cursor and defaults the state filter to active members', async () => {
    prisma.miembro.findMany.mockResolvedValue([]);

    const query = new ListMembersDto();
    await service.findAll('organization-b', query);

    expect(prisma.miembro.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizacionId: 'organization-b', estadoVida: 'ACTIVO' },
        orderBy: { id: 'asc' },
        take: 21,
      }),
    );
    expect(prisma.miembro.findMany.mock.calls[0][0]).not.toHaveProperty('skip');
  });
});
