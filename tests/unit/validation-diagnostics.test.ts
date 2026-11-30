import assert from 'node:assert/strict';
import test from 'node:test';
import {BadRequestException,type ArgumentsHost} from '@nestjs/common';
import {ApiExceptionFilter} from '../../apps/api/src/common/api-exception.filter.js';
test('validation diagnostics log bounded field codes and trace without request bodies or credentials',ctx=>{
 const lines:string[]=[];ctx.mock.method(console,'warn',(line:string)=>lines.push(line));let sent:unknown;
 const request={headers:{authorization:'secret-token'},body:{password:'secret-password',quantity:'secret-value'},method:'POST',route:{path:'/purchase-requests/preview'}};
 const response={status:()=>({json:(value:unknown)=>{sent=value;}})};
 const host={switchToHttp:()=>({getRequest:()=>request,getResponse:()=>response})} as unknown as ArgumentsHost;
 const issues=Array.from({length:12},(_,index)=>({field:`items.${index}.quantity`,code:'INVALID_DECIMAL_STRING',message:'not logged'}));
 new ApiExceptionFilter().catch(new BadRequestException({code:'INVALID_DECIMAL_STRING',message:'quantity invalid',details:{issues}}),host);
 assert.equal(lines.length,1);const log=JSON.parse(lines[0]!);assert.equal(log.issueCount,12);assert.equal(log.issues.length,10);assert.ok(log.traceId);assert.ok(!lines[0]!.includes('secret'));assert.ok(sent);
});
