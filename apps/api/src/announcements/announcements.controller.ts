import { Body, Controller, Get, Param, Post, Put, Req, Res, UseGuards, ParseUUIDPipe } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { FilesService } from '../files/files.service.js';
import { AnnouncementsService } from './announcements.service.js';
@Controller('announcements')
@UseGuards(AuthGuard)
export class AnnouncementsController {
  constructor(private readonly service:AnnouncementsService,private readonly files:FilesService){}
  @Get('manage') manage(@Req() r:AuthenticatedRequest){return this.service.manage(r.auth!.user);}
  @Get('options') options(@Req() r:AuthenticatedRequest){return this.service.options(r.auth!.user);}
  @Get() inbox(@Req() r:AuthenticatedRequest){return this.service.inbox(r.auth!.user);}
  @Post() save(@Req() r:AuthenticatedRequest,@Body() body:Record<string,unknown>){return this.service.save(r.auth!.user,body??{});}
  @Put(':id') update(@Req() r:AuthenticatedRequest,@Param('id',ParseUUIDPipe) id:string,@Body() body:Record<string,unknown>){return this.service.save(r.auth!.user,body??{},id);}
  @Post(':id/publish') publish(@Req() r:AuthenticatedRequest,@Param('id',ParseUUIDPipe) id:string,@Body() body:{expectedVersion?:number}){return this.service.publish(r.auth!.user,id,body?.expectedVersion);}
  @Post(':id/recall') recall(@Req() r:AuthenticatedRequest,@Param('id',ParseUUIDPipe) id:string,@Body() body:{expectedVersion?:number}){return this.service.recall(r.auth!.user,id,body?.expectedVersion);}
  @Post(':id/pin') pin(@Req() r:AuthenticatedRequest,@Param('id',ParseUUIDPipe) id:string,@Body() body:{expectedVersion?:number;pinned?:boolean}){return this.service.pin(r.auth!.user,id,body?.expectedVersion,body?.pinned);}
  @Get(':id/receipts') receipts(@Req() r:AuthenticatedRequest,@Param('id',ParseUUIDPipe) id:string){return this.service.receipts(r.auth!.user,id);}
  @Get(':id') detail(@Req() r:AuthenticatedRequest,@Param('id',ParseUUIDPipe) id:string){return this.service.detail(r.auth!.user,id);}
  @Post(':id/sign') sign(@Req() r:AuthenticatedRequest,@Param('id',ParseUUIDPipe) id:string){return this.service.sign(r.auth!.user,id);}
  @Get(':id/files/:fileId') async download(@Req() r:AuthenticatedRequest,@Param('id',ParseUUIDPipe) id:string,@Param('fileId',ParseUUIDPipe) fileId:string,@Res() response:{setHeader(n:string,v:string):void;end(b:Buffer):void}){
    const file=await this.service.file(r.auth!.user,id,fileId);
    const result=await this.files.download(file.ownerId,fileId);
    response.setHeader('content-type',file.mimeType);response.setHeader('cache-control','private, no-store');response.end(result.bytes);
  }
}
