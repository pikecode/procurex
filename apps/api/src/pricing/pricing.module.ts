import { PriceManagementService } from './price-management.service.js';
import { PriceManagementController } from './price-management.controller.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CommandsModule } from '../commands/commands.module.js';
import { PricingController } from './pricing.controller.js';
import { PricingService } from './pricing.service.js';

@Module({
  imports: [AuthModule, CommandsModule, AuditModule],
  controllers: [PricingController, PriceManagementController],
  providers: [PricingService, PriceManagementService],
  exports: [PricingService],
})
export class PricingModule {}
