import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, PrismaClient } from '@prisma/client';
import QRCode from 'qrcode';
import { createHash, randomInt } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import {
  CastVoteDto,
  CloseElectionDto,
  CreateConvocationDto,
  CreateElectionDto,
  OpenElectionTableDto,
} from './dto/elections.dto';

@Injectable()
export class ElectionsService implements OnModuleDestroy {
  private readonly logger = new Logger(ElectionsService.name);
  private readonly reader: PrismaClient;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    const readUrl = config.get<string>('DATABASE_READ_URL');
    this.reader = readUrl
      ? new PrismaClient({ datasources: { db: { url: readUrl } } })
      : this.prisma;
    if (!readUrl) {
      this.logger.warn('DATABASE_READ_URL is not set; election results will use the primary database');
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.reader !== this.prisma) await this.reader.$disconnect();
  }

  async createElection(organizacionId: string, input: CreateElectionDto) {
    const organization = await this.prisma.organizacion.findUnique({
      where: { id: organizacionId },
      select: { id: true },
    });
    if (!organization) throw new NotFoundException('Organización no encontrada');

    return this.prisma.procesoElectoral.create({
      data: {
        organizacionId,
        nombre: input.nombre.trim(),
        estado: 'BORRADOR',
        fechaInicio: input.fechaInicio ? new Date(input.fechaInicio) : null,
      },
    });
  }

  async createConvocation(
    electionId: string,
    organizacionId: string,
    input: CreateConvocationDto,
  ) {
    const candidatos = [...new Set(input.candidatos.map((candidate) => candidate.trim()))];
    if (candidatos.length !== input.candidatos.length || candidatos.some((candidate) => !candidate)) {
      throw new BadRequestException('La lista de candidatos contiene duplicados o valores vacíos');
    }

    return this.prisma.$transaction(async (tx) => {
      const election = await tx.procesoElectoral.findFirst({
        where: { id: electionId, organizacionId },
        select: { id: true, estado: true },
      });
      if (!election) throw new NotFoundException('Proceso electoral no encontrado');
      if (election.estado === 'CERRADO') {
        throw new ConflictException('No se puede convocar un proceso cerrado');
      }

      const fechaPublicacion = new Date();
      const contenido = JSON.stringify({ candidatos });
      const convocatoriaHash = this.hash(
        JSON.stringify({ electionId, organizacionId, titulo: input.titulo, contenido, fechaPublicacion }),
      );
      const convocatoria = await tx.convocatoria.create({
        data: {
          organizacionId,
          procesoElectoralId: electionId,
          titulo: input.titulo.trim(),
          contenido,
          fechaPublicacion,
          fechaLimite: input.fechaLimite ? new Date(input.fechaLimite) : null,
          estado: 'PUBLICADA',
        },
      });
      await tx.procesoElectoral.update({
        where: { id: electionId },
        data: { estado: 'CONVOCADO', hash: convocatoriaHash },
      });
      const qrCode = await QRCode.toDataURL(
        JSON.stringify({ electionId, convocatoriaId: convocatoria.id, hash: convocatoriaHash }),
        { errorCorrectionLevel: 'M' },
      );
      return { convocatoria, hash: convocatoriaHash, qrCode };
    });
  }

  async openTable(
    electionId: string,
    organizacionId: string,
    input: OpenElectionTableDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const election = await tx.procesoElectoral.findFirst({
        where: { id: electionId, organizacionId },
        select: { id: true, estado: true },
      });
      if (!election) throw new NotFoundException('Proceso electoral no encontrado');
      if (election.estado === 'CERRADO') throw new ConflictException('El proceso electoral está cerrado');

      if (input.nivelId) {
        const level = await tx.nivel.findFirst({
          where: { id: input.nivelId, organizacionId },
          select: { id: true },
        });
        if (!level) throw new NotFoundException('Nivel no encontrado en la organización');
      }

      const mesa = await tx.mesa.create({
        data: {
          organizacionId,
          procesoElectoralId: electionId,
          nivelId: input.nivelId,
          nombre: input.nombre.trim(),
          estado: 'ABIERTA',
        },
      });
      await tx.procesoElectoral.update({
        where: { id: electionId },
        data: { estado: 'EN_CURSO' },
      });
      return mesa;
    });
  }

  async castVote(
    electionId: string,
    organizacionId: string,
    miembroId: string,
    input: CastVoteDto,
  ) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const election = await tx.procesoElectoral.findFirst({
            where: { id: electionId, organizacionId },
            select: { id: true, estado: true },
          });
          if (!election) throw new NotFoundException('Proceso electoral no encontrado');
          if (election.estado === 'CERRADO') throw new ConflictException('El proceso electoral está cerrado');

          const mesa = await tx.mesa.findFirst({
            where: { id: input.mesaId, procesoElectoralId: electionId, organizacionId },
            select: { id: true, estado: true },
          });
          if (!mesa) throw new NotFoundException('Mesa no encontrada en este proceso');
          if (mesa.estado !== 'ABIERTA') throw new ConflictException('La mesa no está abierta');

          const member = await tx.miembro.findFirst({
            where: { id: miembroId, organizacionId },
            select: { id: true, estadoVida: true },
          });
          if (!member) throw new ForbiddenException('El usuario no tiene membresía en esta organización');
          if (member.estadoVida === 'FALLECIDO') {
            throw new GoneException('El miembro figura como fallecido y no puede votar');
          }
          if (member.estadoVida !== 'ACTIVO') {
            throw new ForbiddenException('Solo los miembros activos pueden votar');
          }

          const convocatoria = await tx.convocatoria.findFirst({
            where: { procesoElectoralId: electionId, organizacionId },
            orderBy: { fechaPublicacion: 'desc' },
            select: { contenido: true },
          });
          if (!convocatoria || !this.parseCandidates(convocatoria.contenido).includes(input.candidatoId)) {
            throw new BadRequestException('El candidato no pertenece a la convocatoria vigente');
          }

          const existingVote = await tx.votoEmision.findFirst({
            where: { mesaId: mesa.id, miembroId },
            select: { id: true },
          });
          if (existingVote) throw new ConflictException('El miembro ya votó en esta mesa');

          const timestamp = new Date();
          const cifrado = this.hash(`${input.candidatoId}${mesa.id}${miembroId}${timestamp.toISOString()}`);
          const rvvCodigo = randomInt(0, 1_000_000).toString().padStart(6, '0');
          const reciboHash = this.hash(`${cifrado}${rvvCodigo}${timestamp.toISOString()}`);

          return tx.votoEmision.create({
            data: {
              organizacionId,
              mesaId: mesa.id,
              miembroId,
              cifrado,
              rvvCodigo,
              reciboHash,
              timestamp,
            },
            select: { id: true, rvvCodigo: true, reciboHash: true, timestamp: true },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') throw new ConflictException('El miembro ya votó en esta mesa');
        if (error.code === 'P2034') {
          throw new ConflictException('El voto coincidió con otra operación; vuelva a intentar');
        }
      }
      throw error;
    }
  }

  async closeElection(electionId: string, organizacionId: string, input: CloseElectionDto) {
    return this.prisma.$transaction(
      async (tx) => {
        const election = await tx.procesoElectoral.findFirst({
          where: { id: electionId, organizacionId },
          select: { id: true, estado: true },
        });
        if (!election) throw new NotFoundException('Proceso electoral no encontrado');
        if (election.estado === 'CERRADO') throw new ConflictException('El proceso electoral ya está cerrado');

        const convocatoria = await tx.convocatoria.findFirst({
          where: { procesoElectoralId: electionId, organizacionId },
          orderBy: { fechaPublicacion: 'desc' },
          select: { contenido: true },
        });
        if (!convocatoria) throw new ConflictException('El proceso no tiene convocatoria');
        const candidatos = this.parseCandidates(convocatoria.contenido);

        const members = await tx.miembro.findMany({
          where: { organizacionId, estadoVida: { in: ['ACTIVO', 'FALLECIDO'] } },
          select: { id: true, estadoVida: true },
        });
        const padronActivo = members.filter((member) => member.estadoVida === 'ACTIVO').length;
        const fallecidosExcluidos = members.filter((member) => member.estadoVida === 'FALLECIDO').length;
        const activeMemberIds = new Set(
          members.filter((member) => member.estadoVida === 'ACTIVO').map((member) => member.id),
        );
        const votes = await tx.votoEmision.findMany({
          where: {
            organizacionId,
            mesa: { is: { procesoElectoralId: electionId } },
            miembro: { is: { estadoVida: 'ACTIVO' } },
          },
          select: { mesaId: true, miembroId: true, timestamp: true, cifrado: true },
        });
        const counts = this.tally(votes, candidatos, activeMemberIds);
        const nivelId = await this.resolveActaLevel(tx, organizacionId, input.nivelId);
        const summary = {
          procesoElectoralId: electionId,
          conteos: counts,
          votosEmitidosActivos: votes.length,
          padronActivo,
          fallecidosExcluidos,
        };
        const fecha = new Date();
        const contenido = [
          `Padrón activo: ${padronActivo}, Fallecidos excluidos: ${fallecidosExcluidos}`,
          JSON.stringify(summary),
        ].join('\n');
        const hash = this.hash(contenido);

        await tx.procesoElectoral.update({
          where: { id: electionId },
          data: { estado: 'CERRADO', fechaFin: fecha, hash },
        });
        const acta = await tx.acta.create({
          data: {
            organizacionId,
            nivelId,
            tipo: 'ESCRUTINIO',
            contenido,
            archivoUrl: `acta://${electionId}/${fecha.toISOString()}`,
            firmas: [],
            hash,
            fecha,
          },
          select: { id: true, tipo: true, hash: true, fecha: true },
        });
        return { acta, ...summary };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async getResults(electionId: string, organizacionId: string) {
    const election = await this.reader.procesoElectoral.findFirst({
      where: { id: electionId, organizacionId },
      select: { id: true, nombre: true, estado: true, fechaFin: true },
    });
    if (!election) throw new NotFoundException('Proceso electoral no encontrado');
    if (election.estado !== 'CERRADO') {
      throw new ConflictException('Los resultados estarán disponibles al cerrar el proceso');
    }

    const convocatoria = await this.reader.convocatoria.findFirst({
      where: { procesoElectoralId: electionId, organizacionId },
      orderBy: { fechaPublicacion: 'desc' },
      select: { contenido: true },
    });
    if (!convocatoria) throw new ConflictException('El proceso no tiene convocatoria');
    const candidatos = this.parseCandidates(convocatoria.contenido);
    const [members, votes] = await Promise.all([
      this.reader.miembro.findMany({
        where: { organizacionId, estadoVida: { in: ['ACTIVO', 'FALLECIDO'] } },
        select: { id: true, estadoVida: true },
      }),
      this.reader.votoEmision.findMany({
        where: {
          organizacionId,
          mesa: { is: { procesoElectoralId: electionId } },
          miembro: { is: { estadoVida: 'ACTIVO' } },
        },
        select: { mesaId: true, miembroId: true, timestamp: true, cifrado: true },
      }),
    ]);
    const padronActivo = members.filter((member) => member.estadoVida === 'ACTIVO').length;
    const fallecidosExcluidos = members.filter((member) => member.estadoVida === 'FALLECIDO').length;
    const activeMemberIds = new Set(
      members.filter((member) => member.estadoVida === 'ACTIVO').map((member) => member.id),
    );

    return {
      election,
      padronActivo,
      fallecidosExcluidos,
      votosValidos: votes.length,
      conteos: this.tally(votes, candidatos, activeMemberIds),
    };
  }

  private async resolveActaLevel(
    tx: Prisma.TransactionClient,
    organizacionId: string,
    requestedLevelId?: string,
  ): Promise<string> {
    const level = requestedLevelId
      ? await tx.nivel.findFirst({ where: { id: requestedLevelId, organizacionId }, select: { id: true } })
      : await tx.nivel.findFirst({
          where: { organizacionId },
          orderBy: { orden: 'asc' },
          select: { id: true },
        });
    if (!level) throw new BadRequestException('Debe existir o proporcionarse un nivel para registrar el acta');
    return level.id;
  }

  private parseCandidates(content: string): string[] {
    try {
      const parsed = JSON.parse(content) as { candidatos?: unknown };
      if (
        parsed &&
        Array.isArray(parsed.candidatos) &&
        parsed.candidatos.every((candidate) => typeof candidate === 'string')
      ) {
        return parsed.candidatos;
      }
    } catch {
      // Older convocations may contain plain text; they have no candidate list to tally.
    }
    return [];
  }

  private tally(
    votes: Array<{ mesaId: string; miembroId: string; timestamp: Date; cifrado: string }>,
    candidatos: string[],
    activeMemberIds: Set<string>,
  ) {
    const counts = new Map(candidatos.map((candidateId) => [candidateId, 0]));
    let unmatchedVotes = 0;
    for (const vote of votes) {
      if (!activeMemberIds.has(vote.miembroId)) continue;
      const timestamp = vote.timestamp.toISOString();
      const candidateId = candidatos.find(
        (candidate) =>
          this.hash(`${candidate}${vote.mesaId}${vote.miembroId}${timestamp}`) === vote.cifrado,
      );
      if (candidateId) counts.set(candidateId, (counts.get(candidateId) ?? 0) + 1);
      else unmatchedVotes += 1;
    }
    return {
      porCandidato: [...counts].map(([candidatoId, votos]) => ({ candidatoId, votos })),
      votosNoReconocidos: unmatchedVotes,
    };
  }

  private hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
}
