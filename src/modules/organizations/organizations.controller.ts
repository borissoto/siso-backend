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
import { Public } from '../../common/decorators/public.decorator';
import { CreateOrganizationDto } from './dto/create-organization.dto';
import { ListOrganizationsDto } from './dto/list-organizations.dto';
import { UpdateOrganizationDto } from './dto/update-organization.dto';
import { OrganizationsService } from './organizations.service';

@Controller({ path: 'organizations', version: '1' })
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Post()
  create(@Body() input: CreateOrganizationDto) {
    return this.organizations.create(input);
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

  @Get(':id/stats')
  getStats(@Param('id', ParseUUIDPipe) id: string) {
    return this.organizations.getStats(id);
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
