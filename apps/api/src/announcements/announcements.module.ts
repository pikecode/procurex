import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { FilesModule } from '../files/files.module.js';
import { AnnouncementsController } from './announcements.controller.js';
import { AnnouncementsService } from './announcements.service.js';
@Module({imports:[AuthModule,DatabaseModule,FilesModule],controllers:[AnnouncementsController],providers:[AnnouncementsService]})
export class AnnouncementsModule {}
