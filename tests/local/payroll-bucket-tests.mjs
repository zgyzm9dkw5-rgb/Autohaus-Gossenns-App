#!/usr/bin/env node
// Synthetic mocked Storage client only; no network.
import assert from 'node:assert/strict';
import {configurePayrollBucket,PAYROLL_BUCKET,PAYROLL_MAX_BYTES,PAYROLL_CONTENT_TYPES} from './payroll-bucket-config.mjs';
function mock({initial={public:false,file_size_limit:null,allowed_mime_types:null},verify=true,getError=null,updateError=null}={}){
 let state={...initial};const calls=[];
 return {calls,storage:{async getBucket(id){calls.push(['get',id]);return getError?{error:getError}:{data:{...state}};},
 async updateBucket(id,opts){calls.push(['update',id,opts]);if(updateError)return {error:updateError};if(verify)state={public:opts.public,file_size_limit:opts.fileSizeLimit,allowed_mime_types:opts.allowedMimeTypes};return {data:{}};}}};
}
let m=mock();
await assert.rejects(()=>configurePayrollBucket(m.storage),/Independent staging/);assert.equal(m.calls.length,0);
const r=await configurePayrollBucket(m.storage,{confirmedIndependentStaging:true});
assert.equal(r.changed,true);assert.deepEqual(m.calls,[['get',PAYROLL_BUCKET],['update',PAYROLL_BUCKET,{public:false,fileSizeLimit:26214400,allowedMimeTypes:['application/pdf']}],['get',PAYROLL_BUCKET]]);
assert.equal(r.bucket.file_size_limit,PAYROLL_MAX_BYTES);assert.deepEqual(r.bucket.allowed_mime_types,PAYROLL_CONTENT_TYPES);
m=mock({initial:{public:false,file_size_limit:PAYROLL_MAX_BYTES,allowed_mime_types:PAYROLL_CONTENT_TYPES}});
assert.equal((await configurePayrollBucket(m.storage,{confirmedIndependentStaging:true})).changed,false);assert.equal(m.calls.length,1);
m=mock({initial:{public:true,file_size_limit:null,allowed_mime_types:null}});
await assert.rejects(()=>configurePayrollBucket(m.storage,{confirmedIndependentStaging:true}),/Unexpected public/);assert.equal(m.calls.length,1);
m=mock({verify:false});
await assert.rejects(()=>configurePayrollBucket(m.storage,{confirmedIndependentStaging:true}),/not verified/);
m=mock({getError:Error('get failed')});
await assert.rejects(()=>configurePayrollBucket(m.storage,{confirmedIndependentStaging:true}),/get failed/);assert.equal(m.calls.length,1);
m=mock({updateError:Error('update failed')});
await assert.rejects(()=>configurePayrollBucket(m.storage,{confirmedIndependentStaging:true}),/update failed/);assert.equal(m.calls.length,2);
console.log('PASS mock: explicit staging guard, exact private PDF-only 25 MiB update, verification, idempotency, unexpected public bucket refused and failures surfaced.');
