import { SettlementLedgersController } from './settlement-ledgers.controller.js';
import { SettlementLedgersService } from './settlement-ledgers.service.js';
import { ReportStatementsController } from './report-statements.controller.js';
import { DirectStatementsService } from '../direct-statements/direct-statements.service.js';
import { StoreStatementsService } from '../store-statements/store-statements.service.js';
import { SupplierStatementsService } from '../supplier-statements/supplier-statements.service.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { ReportsController } from './reports.controller.js';
import { ExportsController } from './exports.controller.js';
import { ReportsService } from './reports.service.js';

@Module({ imports: [AuthModule, DatabaseModule], controllers: [ReportsController, ExportsController, ReportStatementsController, SettlementLedgersController], providers: [SettlementLedgersService, ReportsService, DirectStatementsService, StoreStatementsService, SupplierStatementsService] })
export class ReportsModule {}
