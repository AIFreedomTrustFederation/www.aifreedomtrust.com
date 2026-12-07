// D1 persistence only. No HTTP routes, no trust decisions, no deployment side effects.
export const INSERT="INSERT INTO verification_receipts (id, execution_id, repository, commit_sha, workflow_run_id, outcome, verified_at, evidence_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(execution_id) DO NOTHING";
export const SELECT="SELECT id, execution_id, repository, commit_sha, workflow_run_id, outcome, verified_at, evidence_hash FROM verification_receipts WHERE execution_id = ? LIMIT 1";
export const FIELDS=["id","execution_id","repository","commit_sha","workflow_run_id","outcome","verified_at","evidence_hash"];
function validateReceipt(r){
  if(!r||typeof r!=="object"||Array.isArray(r)||Object.keys(r).length!==FIELDS.length||FIELDS.some(k=>!Object.hasOwn(r,k)||typeof r[k]!=="string"))throw new Error("invalid_receipt");
  const id=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
  if(!id.test(r.id)||!id.test(r.execution_id)||!/^AIFreedomTrustFederation\/[A-Za-z0-9_.-]{1,100}$/.test(r.repository)||!/^[a-f0-9]{40}$/.test(r.commit_sha)||!/^[1-9]\d{0,15}$/.test(r.workflow_run_id)||!Number.isSafeInteger(Number(r.workflow_run_id))||!["verified_success","verified_run_metadata"].includes(r.outcome)||!/^[a-f0-9]{64}$/.test(r.evidence_hash)||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(r.verified_at)||!Number.isFinite(Date.parse(r.verified_at))||new Date(r.verified_at).toISOString()!==r.verified_at)throw new Error("invalid_receipt");
  return Object.fromEntries(FIELDS.map(k=>[k,r[k]]));
}
export async function persistReceipt(db,receipt){
  // Internal persistence boundary only. Caller must already have independently verified
  // workload identity, execution and all required evidence. Never call from raw submissions.
  const r=validateReceipt(receipt);
  if(!db||typeof db.prepare!=="function"||typeof db.batch!=="function")throw new Error("d1_binding_missing");
  let results;
  try{results=await db.batch([db.prepare(INSERT).bind(...FIELDS.map(k=>r[k])),db.prepare(SELECT).bind(r.execution_id)]);}catch{throw new Error("d1_write_unconfirmed");}
  if(!Array.isArray(results)||results.length!==2||results.some(x=>x?.success!==true)||![0,1].includes(results[0].meta?.changes)||!Array.isArray(results[1].results)||results[1].results.length!==1)throw new Error("d1_write_unconfirmed");
  const saved=results[1].results[0];
  if(FIELDS.some(k=>saved?.[k]!==r[k]))return {state:"conflict",execution_id:r.execution_id};
  return {state:"persisted",created:results[0].meta.changes===1,execution_id:r.execution_id,id:r.id};
}
