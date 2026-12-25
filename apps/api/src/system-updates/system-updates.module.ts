import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { SystemUpdatesController } from './system-updates.controller.js';
import { SystemUpdatesService } from './system-updates.service.js';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [SystemUpdatesController],
  providers: [SystemUpdatesService],
})
export class SystemUpdatesModule {}
