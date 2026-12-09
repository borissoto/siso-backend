import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { RequireTenant } from '../../common/decorators/require-tenant.decorator';
import { CreateOrganizationDto } from './dto/create-organization.dto';
import { CreateLevelDto } from './dto/create-level.dto';
import { ListOrganizationsDto } from './dto/list-organizations.dto';
import { UpdateOrganizationDto } from './dto/update-organization.dto';
import { OrganizationsService } from './organizations.service';

@Controller({ path: 'organizations', version: '1' })
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Post()
  create(
    @Body() input: CreateOrganizationDto,
    @CurrentUser() user: { userId: string },
  ) {
    return this.organizations.create(input, user.userId);
  }

  @Post(':orgId/levels')
  @RequireTenant()
  createChildLevel(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() input: CreateLevelDto,
    @CurrentTenant() tenant: { nivelId: string; rol: string },
  ) {
    return this.organizations.createChildLevel(
      orgId,
      input.padreId,
      tenant.rol,
      input,
    );
  }

  @Get()
  findAll(@Query() query: ListOrganizationsDto) {
    return this.organizations.findAll(query);
  }

  @Get(':id/public')
  @Public()
  findPublic(@Param('id', ParseUUIDPipe) id: string) {
    return this.organizations.findPublic(id);
  }

  @Get(':orgId/stats')
  @RequireTenant()
  getStats(@Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.organizations.getStats(orgId);
  }

  @Get(':id/transparency')
  getTransparency(@Param('id', ParseUUIDPipe) id: string) {
    return this.organizations.getTransparency(id);
  }

  @Get(':id/directory')
  @Public()
  getDirectory(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListOrganizationsDto,
  ) {
    return this.organizations.getDirectory(id, query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.organizations.findOne(id);
  }

  @Put(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: UpdateOrganizationDto,
  ) {
    return this.organizations.update(id, input);
  }
}
