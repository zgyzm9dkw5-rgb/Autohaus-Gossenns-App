// PROPOSAL ONLY: no client creation, credentials or automatic execution.
// Invoke only with a separately authorized and verified isolated staging Storage API client.
export const PAYROLL_BUCKET='payroll-pdfs';
export const PAYROLL_MAX_BYTES=25*1024*1024;
export const PAYROLL_CONTENT_TYPES=['application/pdf'];
const matches=b=>b?.public===false&&Number(b.file_size_limit)===PAYROLL_MAX_BYTES
  &&Array.isArray(b.allowed_mime_types)&&b.allowed_mime_types.length===1&&b.allowed_mime_types[0]===PAYROLL_CONTENT_TYPES[0];
export async function configurePayrollBucket(storage,{confirmedIndependentStaging=false}={}){
 if(confirmedIndependentStaging!==true)throw Error('Independent staging must be verified and authorized first.');
 const initial=await storage.getBucket(PAYROLL_BUCKET);
 if(initial.error)throw initial.error;
 if(initial.data?.public!==false)throw Error('Unexpected public or missing payroll bucket; stop for explicit review.');
 if(matches(initial.data))return {changed:false,bucket:initial.data};
 const update=await storage.updateBucket(PAYROLL_BUCKET,{public:false,fileSizeLimit:PAYROLL_MAX_BYTES,allowedMimeTypes:[...PAYROLL_CONTENT_TYPES]});
 if(update.error)throw update.error;
 const verified=await storage.getBucket(PAYROLL_BUCKET);
 if(verified.error)throw verified.error;
 if(!matches(verified.data))throw Error('Storage restrictions were not verified; investigate before using this bucket.');
 return {changed:true,bucket:verified.data};
}
