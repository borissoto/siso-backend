import { SetMetadata } from '@nestjs/common';

export const ALLOW_INACTIVE_TENANT_MEMBER_KEY = 'allowInactiveTenantMember';
export const AllowInactiveTenantMember = () => SetMetadata(ALLOW_INACTIVE_TENANT_MEMBER_KEY, true);
