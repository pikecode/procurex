import { NoSupplyRefundsController } from '../supplier-prepayments/no-supply-refunds.controller.js';
import { SupplierPrepaymentsController } from '../supplier-prepayments/supplier-prepayments.controller.js';
import { SupplierConfirmationService } from '../supplier-prepayments/supplier-confirmation.service.js';
import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { CommandsModule } from '../commands/commands.module.js';
import { FreightConfirmationsModule } from '../freight-confirmations/freight-confirmations.module.js';
import { SupplierOrdersController } from './supplier-orders.controller.js';
import { CashOrdersController } from './cash-orders.controller.js';
import { SupplierOrdersService } from './supplier-orders.service.js';

@Module({
  imports: [AuthModule, AuditModule, CommandsModule, FreightConfirmationsModule],
  controllers: [SupplierOrdersController, CashOrdersController, SupplierPrepaymentsController, NoSupplyRefundsController],
  providers: [SupplierOrdersService, SupplierConfirmationService],
})
export class SupplierOrdersModule {}
