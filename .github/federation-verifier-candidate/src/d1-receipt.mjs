// Internal D1 persistence only. No new trust decisions, routes or acceptance issuer.
export const FIELDS=["id","execution_id","repository","commit_sha","workflow_run_id","outcome","verified_at","evidence_hash"];
export const METADATA_TABLE="verified_run_metadata_receipts";
export const ACCEPTANCE_TABLE="verified_acceptance_receipts";
const LEGACY="verification_receipts";
const TABLES={verified_run_metadata:METADATA_TABLE,verified_success:ACCEPTANCE_TABLE};
const select=table=>"SELECT "+FIELDS.join(", ")+" FROM "+table+" WHERE execution_id = ? LIMIT 1";
const identity=["repository","commit_sha","workflow_run_id"];
function insert(target,other){
  // A batch is atomic on D1. Never create a new scoped receipt over an
  // existing legacy receipt of the same outcome, an unknown legacy outcome,
  // or any contradictory execution identity, even if another scope is used.
  const mismatch=identity.map(k=>k+" IS NOT ?").join(" OR ");
  return "INSERT INTO "+target+" ("+FIELDS.join(", ")+") SELECT ?, ?, ?, ?, ?, ?, ?, ? "+
    "WHERE NOT EXISTS (SELECT 1 FROM "+LEGACY+" WHERE execution_id = ? AND (outcome IS NULL OR outcome NOT IN ('verified_run_metadata','verified_success') OR outcome = ? OR "+mismatch+")) "+
    "AND NOT EXISTS (SELECT 1 FROM "+other+" WHERE execution_id = ? AND ("+mismatch+")) "+
    "AND NOT EXISTS (SELECT 1 FROM "+LEGACY+" WHERE id = ? AND execution_id IS NOT ? AND outcome = ?) ON CONFLICT(execution_id) DO NOTHING";
}
function validateReceipt(r){
  if(!r||typeof r!=="object"||Array.isArray(r)||Object.keys(r).length!==FIELDS.length||FIELDS.some(k=>!Object.hasOwn(r,k)||typeof r[k]!=="string"))throw new Error("invalid_receipt");
  const id=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
  if(!id.test(r.id)||!id.test(r.execution_id)||!/^AIFreedomTrustFederation\/[A-Za-z0-9_.-]{1,100}$/.test(r.repository)||!/^[a-f0-9]{40}$/.test(r.commit_sha)||!/^[1-9]\d{0,15}$/.test(r.workflow_run_id)||!Number.isSafeInteger(Number(r.workflow_run_id))||!Object.hasOwn(TABLES,r.outcome)||!/^[a-f0-9]{64}$/.test(r.evidence_hash)||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(r.verified_at)||!Number.isFinite(Date.parse(r.verified_at))||new Date(r.verified_at).toISOString()!==r.verified_at)throw new Error("invalid_receipt");
  return Object.fromEntries(FIELDS.map(k=>[k,r[k]]));
}
export async function persistReceipt(db,receipt){
  // Caller must independently verify all evidence required for its outcome.
  // Full acceptance is not issued by the current metadata-only Worker.
  const r=validateReceipt(receipt),target=TABLES[r.outcome],other=r.outcome==="verified_run_metadata"?ACCEPTANCE_TABLE:METADATA_TABLE;
  if(!db||typeof db.prepare!=="function"||typeof db.batch!=="function")throw new Error("d1_binding_missing");
  const values=identity.map(k=>r[k]);
  let results;
  try{results=await db.batch([
    db.prepare(insert(target,other)).bind(...FIELDS.map(k=>r[k]),r.execution_id,r.outcome,...values,r.execution_id,...values,r.id,r.execution_id,r.outcome),
    db.prepare(select(target)).bind(r.execution_id),
    db.prepare(select(other)).bind(r.execution_id),
    db.prepare(select(LEGACY)).bind(r.execution_id),
    db.prepare("SELECT execution_id FROM "+LEGACY+" WHERE id = ? AND execution_id IS NOT ? AND outcome = ? LIMIT 1").bind(r.id,r.execution_id,r.outcome)
  ]);}catch{throw new Error("d1_write_unconfirmed");}
  if(!Array.isArray(results)||results.length!==5||results.some(x=>x?.success!==true)||![0,1].includes(results[0].meta?.changes)||results.slice(1).some(x=>!Array.isArray(x.results)||x.results.length>1))throw new Error("d1_write_unconfirmed");
  const [saved,peer,legacy,legacyIdCollision]=results.slice(1).map(x=>x.results[0]);
  const conflict=()=>({state:"conflict",execution_id:r.execution_id});
  if([saved,peer,legacy].some(x=>x&&(x.execution_id!==r.execution_id||identity.some(k=>x[k]!==r[k]))))return conflict();
  if(legacyIdCollision||legacy&&!Object.hasOwn(TABLES,legacy.outcome))return conflict();
  // A legacy same-scope row is authoritative for exact retries only.
  const prior=legacy?.outcome===r.outcome?legacy:null;
  if([saved,prior].some(x=>x&&FIELDS.some(k=>x[k]!==r[k])))return conflict();
  if(!saved&&!prior)throw new Error("d1_write_unconfirmed");
  if(results[0].meta.changes===1&&(!saved||prior))throw new Error("d1_write_unconfirmed");
  return {state:"persisted",created:results[0].meta.changes===1,execution_id:r.execution_id,id:r.id};
}
