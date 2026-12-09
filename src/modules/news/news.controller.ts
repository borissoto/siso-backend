import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { FastifyRequest } from 'fastify';
import { RequireTenant } from '../../common/decorators/require-tenant.decorator';
import {
  CreateNewsDto,
  ListNewsDto,
  NewsReactionDto,
  ReadBatchDto,
  UpdateNewsDto,
} from './dto/news.dto';
import { NewsService } from './news.service';

interface AuthenticatedNewsRequest extends FastifyRequest {
  user: { userId: string };
  tenant: { organizacionId: string; miembroId: string; rol: string };
}

@Controller({ path: 'organizations/:orgId/news', version: '1' })
@RequireTenant()
export class OrganizationNewsController {
  constructor(private readonly news: NewsService) {}

  @Post()
  create(@Param('orgId') orgId: string, @Req() request: AuthenticatedNewsRequest) {
    return this.news.createFromRequest(orgId, request.user.userId, request.tenant, request);
  }
}

@Controller({ path: 'news', version: '1' })
@RequireTenant()
export class NewsController {
  constructor(private readonly news: NewsService) {}

  @Get()
  findAll(@Query() query: ListNewsDto, @Req() request: AuthenticatedNewsRequest) {
    return this.news.findAll(query, request.tenant.organizacionId);
  }

  @Get('search')
  search(@Query() query: ListNewsDto, @Req() request: AuthenticatedNewsRequest) {
    return this.news.search(query, request.tenant.organizacionId);
  }

  @Post('read-batch')
  readBatch(@Body() input: ReadBatchDto, @Req() request: AuthenticatedNewsRequest) {
    return this.news.readBatch(input, request.user.userId, request.tenant.organizacionId);
  }

  @Get(':id/reactions')
  getReactions(@Param('id') id: string, @Req() request: AuthenticatedNewsRequest) {
    return this.news.getReactions(id, request.tenant.organizacionId);
  }

  @Post(':id/reaction')
  react(
    @Param('id') id: string,
    @Body() input: NewsReactionDto,
    @Req() request: AuthenticatedNewsRequest,
  ) {
    return this.news.react(id, request.user.userId, request.tenant.organizacionId, input);
  }

  @Post(':id/save')
  save(@Param('id') id: string, @Req() request: AuthenticatedNewsRequest) {
    return this.news.save(id, request.user.userId, request.tenant.organizacionId);
  }

  @Delete(':id/save')
  unsave(@Param('id') id: string, @Req() request: AuthenticatedNewsRequest) {
    return this.news.unsave(id, request.user.userId, request.tenant.organizacionId);
  }

  @Post(':id/archive')
  archive(@Param('id') id: string, @Req() request: AuthenticatedNewsRequest) {
    return this.news.archive(id, request.user.userId, request.tenant);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @Req() request: AuthenticatedNewsRequest) {
    return this.news.findOne(id, request.tenant.organizacionId);
  }

  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() input: UpdateNewsDto,
    @Req() request: AuthenticatedNewsRequest,
  ) {
    return this.news.update(id, input, request.user.userId, request.tenant);
  }
}
