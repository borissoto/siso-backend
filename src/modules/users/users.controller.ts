import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipTenant } from '../../common/decorators/skip-tenant.decorator';
import { RegisterFcmTokenDto } from './dto/register-fcm-token.dto';
import { UsersService } from './users.service';

@Controller({ path: 'users', version: '1' })
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Post('fcm-token')
  @HttpCode(HttpStatus.NO_CONTENT)
  @SkipTenant()
  registerFcmToken(
    @CurrentUser() user: { userId: string },
    @Body() input: RegisterFcmTokenDto,
  ): Promise<void> {
    return this.users.registerFcmToken(user.userId, input.token);
  }
}
