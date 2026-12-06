import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { RequireTenant } from '../../common/decorators/require-tenant.decorator';
import { CreateMemberDto } from './dto/create-member.dto';
import { ListMembersDto } from './dto/list-members.dto';
import { UpdateMemberDto } from './dto/update-member.dto';
import { MembersService } from './members.service';

@Controller({ path: 'organizations/:orgId/members', version: '1' })
@RequireTenant()
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get()
  findAll(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: ListMembersDto,
  ) {
    return this.members.findAll(orgId, query);
  }

  @Post()
  create(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() input: CreateMemberDto,
  ) {
    return this.members.create(orgId, input);
  }

  @Get(':id')
  findOne(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.members.findOne(orgId, id);
  }

  @Patch(':id')
  update(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: UpdateMemberDto,
  ) {
    return this.members.update(orgId, id, input);
  }

  @Delete(':id')
  softDelete(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.members.softDelete(orgId, id);
  }
}
