import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { PeriodicStatementsController } from './periodic-statements.controller.js';
import { PeriodicStatementsService } from './periodic-statements.service.js';
@Module({ imports: [AuthModule, DatabaseModule], controllers: [PeriodicStatementsController], providers: [PeriodicStatementsService], exports: [PeriodicStatementsService] })
export class PeriodicStatementsModule {}
