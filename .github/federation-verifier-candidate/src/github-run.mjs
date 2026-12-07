// Read-only GitHub run metadata check. This does not authenticate callers or verify artifacts.
function numericId(v){return typeof v==="string"&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v));}
function validateRunClaim(claim,policy){
  if(!claim||!policy||typeof policy.repository!=="string"||!/^AIFreedomTrustFederation\/[A-Za-z0-9_.-]{1,100}$/.test(policy.repository)||!numericId(policy.repository_id)||!numericId(policy.workflow_id)||typeof policy.workflow_path!=="string"||!/^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/.test(policy.workflow_path)||policy.branch!=="main"||!Array.isArray(policy.events)||!policy.events.length||!policy.events.every(e=>["push","workflow_dispatch","schedule"].includes(e)))throw new Error("invalid_trusted_policy");
  if(claim.repository!==policy.repository||claim.repository_id!==policy.repository_id||claim.workflow_id!==policy.workflow_id||!numericId(claim.run_id)||!numericId(claim.run_attempt)||typeof claim.commit_sha!=="string"||!/^[0-9a-f]{40}$/.test(claim.commit_sha))throw new Error("invalid_run_claim");
}
export function matchRun(claim,policy,run){
  validateRunClaim(claim,policy);
  if(!run||!Number.isSafeInteger(run.id)||String(run.id)!==claim.run_id||!Number.isSafeInteger(run.run_attempt)||String(run.run_attempt)!==claim.run_attempt||!Number.isSafeInteger(run.workflow_id)||String(run.workflow_id)!==policy.workflow_id||run.repository?.id!==Number(policy.repository_id)||run.repository?.full_name!==policy.repository||run.head_repository?.id!==Number(policy.repository_id)||run.head_repository?.full_name!==policy.repository||run.head_sha!==claim.commit_sha||run.head_branch!==policy.branch||!policy.events.includes(run.event)||![policy.workflow_path,`${policy.workflow_path}@${policy.branch}`,`${policy.workflow_path}@refs/heads/${policy.branch}`].includes(run.path))throw new Error("run_identity_mismatch");
  if(run.status!=="completed")return {state:"pending",reason:"run_not_completed"};
  if(run.conclusion!=="success")return {state:"not_successful",reason:"run_not_successful"};
  return {state:"run_metadata_matched",repository:policy.repository,repository_id:policy.repository_id,workflow_id:policy.workflow_id,workflow_path:policy.workflow_path,run_id:claim.run_id,run_attempt:claim.run_attempt,commit_sha:claim.commit_sha,head_branch:run.head_branch,event:run.event,conclusion:run.conclusion};
}
export async function inspectRun(claim,policy,{token,fetcher=fetch,signal}={}){
  validateRunClaim(claim,policy);
  if(typeof token!=="string"||!token||/[\r\n]/.test(token))throw new Error("missing_github_read_credential");
  const url=`https://api.github.com/repos/${policy.repository}/actions/runs/${claim.run_id}/attempts/${claim.run_attempt}`;
  let response;
  try{response=await fetcher(url,{method:"GET",redirect:"error",headers:{"Accept":"application/vnd.github+json","Authorization":`Bearer ${token}`,"X-GitHub-Api-Version":"2022-11-28","User-Agent":"aift-federation-verifier"},signal});}catch{throw new Error("github_unavailable");}
  if(response.status!==200)throw new Error("github_unavailable");
  let data;try{data=await response.json();}catch{throw new Error("invalid_github_response");}
  return matchRun(claim,policy,data);
}
