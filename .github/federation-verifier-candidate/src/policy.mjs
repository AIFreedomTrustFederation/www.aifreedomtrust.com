// Submission authentication is not GitHub evidence verification.
export const MAX_BODY = 16384;
const SHA = /^[0-9a-f]{40}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const REPO = /^AIFreedomTrustFederation\/[A-Za-z0-9_.-]{1,100}$/;
const HEX = /^[0-9a-f]{64}$/;
export async function authorized(request, secret) {
  if (typeof secret !== 'string' || secret.length < 32) return false;
  const header = request.headers.get('authorization') || '';
  if (!header.startsWith('Bearer ') || header.length > 1024) return false;
  const encoder = new TextEncoder();
  const [a,b] = await Promise.all([crypto.subtle.digest('SHA-256', encoder.encode(header.slice(7))), crypto.subtle.digest('SHA-256', encoder.encode(secret))]);
  let diff = 0;
  const x = new Uint8Array(a), y = new Uint8Array(b);
  for (let i=0;i<x.length;i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
export async function readBoundedJSON(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) throw new Error('invalid_body');
  const size = request.headers.get('content-length');
  if (size !== null && (!/^\d+$/.test(size) || Number(size)>MAX_BODY)) throw new Error('too_large');
  if (!request.body) throw new Error('invalid_body');
  const reader = request.body.getReader(); const chunks=[]; let n=0;
  try {
    while (true) {const {done,value}=await reader.read(); if(done) break; n+=value.byteLength; if(n>MAX_BODY){await reader.cancel();throw new Error('too_large');} chunks.push(value);}
  } finally {reader.releaseLock();}
  const bytes=new Uint8Array(n); let offset=0; for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
  try {return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));} catch {throw new Error('invalid_body');}
}
// True only when the request carries no body bytes. The Workers runtime gives every POST a
// non-null body stream, even with Content-Length: 0, so `request.body !== null` is not a usable test.
export async function emptyBody(request) {
  if (request.body === null) return true;
  const size = request.headers.get('content-length');
  if (size !== null && size.trim() !== '0') return false;
  const reader = request.body.getReader();
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) return true;
      if (value && value.byteLength > 0) {await reader.cancel().catch(()=>{}); return false;}
    }
  } finally {reader.releaseLock();}
}
export function normalize(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('invalid_body');
  const allowed=new Set(['execution_id','repository','commit_sha','workflow_run_id','job_id','artifact_checksum']);
  if (Object.keys(body).some(k=>!allowed.has(k))) throw new Error('invalid_body');
  if(typeof body.execution_id!=='string'||!ID.test(body.execution_id)||body.execution_id.startsWith('cron-') || typeof body.repository!=='string'||!REPO.test(body.repository) || typeof body.commit_sha!=='string'||!SHA.test(body.commit_sha)) throw new Error('invalid_body');
  if(typeof body.workflow_run_id!=='string'||!/^\d{1,24}$/.test(body.workflow_run_id)) throw new Error('invalid_body');
  if(body.job_id!==undefined&&(typeof body.job_id!=='string'||!/^\d{1,24}$/.test(body.job_id))) throw new Error('invalid_body');
  if(body.artifact_checksum!==undefined&&(typeof body.artifact_checksum!=='string'||!HEX.test(body.artifact_checksum))) throw new Error('invalid_body');
  return {execution_id:body.execution_id,repository:body.repository,commit_sha:body.commit_sha,workflow_run_id:body.workflow_run_id,job_id:body.job_id??null,artifact_checksum:body.artifact_checksum??null};
}
export async function digest(data) {const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(data)));return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('');}
export function validId(value){return typeof value==='string'&&ID.test(value);}
