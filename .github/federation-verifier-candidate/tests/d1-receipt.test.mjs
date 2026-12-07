import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {persistReceipt,FIELDS,METADATA_TABLE,ACCEPTANCE_TABLE} from '../src/d1-receipt.mjs';
const schema=readFileSync(new URL('../schema.sql',import.meta.url),'utf8');
const migration=readFileSync(new URL('../schema-scoped-receipts-v1.sql',import.meta.url),'utf8');
const full={id:'receipt-1',execution_id:'execution-1',repository:'AIFreedomTrustFederation/www.aifreedomtrust.com',commit_sha:'a'.repeat(40),workflow_run_id:'123',outcome:'verified_success',verified_at:'2026-12-07T09:00:00.000Z',evidence_hash:'b'.repeat(64)};
const meta={...full,outcome:'verified_run_metadata',evidence_hash:'c'.repeat(64)};
function setup({legacy=[],mode='normal',migrate=true}={}){
  const sql=new DatabaseSync(':memory:');sql.exec(schema.split('-- Additive scoped receipt tables')[0]);
  for(const r of legacy)sql.prepare('INSERT INTO verification_receipts ('+FIELDS.join(',')+') VALUES (?,?,?,?,?,?,?,?)').run(...FIELDS.map(k=>r[k]));
  if(migrate){sql.exec(migration);sql.exec(migration);}
  let lost=false;
  return {sql,db:{prepare(query){return {bind(...args){return {query,args};}};},async batch(stmts){
    if(mode==='unavailable')throw Error('offline');
    if(mode==='bad_result')return [];
    sql.exec('BEGIN');
    let out;
    try{out=stmts.map(({query,args})=>{
      const statement=sql.prepare(query);
      if(query.startsWith('INSERT'))return {success:true,meta:{changes:Number(statement.run(...args).changes)},results:[]};
      return {success:true,results:statement.all(...args)};
    });sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}
    if(mode==='lost_ack'&&!lost){lost=true;throw Error('lost response');}
    return out;
  }}};
}
const count=(s,t)=>s.sql.prepare('SELECT COUNT(*) AS n FROM '+t).get().n;
test('both independent receipt scopes coexist in either order; exact retries are idempotent',async()=>{
  for(const order of [[meta,full],[full,meta]]){
    const s=setup();
    for(const r of order)assert.equal((await persistReceipt(s.db,r)).created,true);
    for(const r of order)assert.equal((await persistReceipt(s.db,r)).created,false);
    assert.equal(count(s,METADATA_TABLE),1);assert.equal(count(s,ACCEPTANCE_TABLE),1);
    assert.equal(count(s,'verification_receipts'),0);
  }
});
test('same-scope conflicting evidence is immutable',async()=>{
  const s=setup();await persistReceipt(s.db,meta);
  for(const patch of [{evidence_hash:'d'.repeat(64)},{verified_at:'2026-12-07T09:01:00.000Z'},{id:'different'}])assert.equal((await persistReceipt(s.db,{...meta,...patch})).state,'conflict');
  assert.equal(s.sql.prepare('SELECT evidence_hash FROM '+METADATA_TABLE).get().evidence_hash,meta.evidence_hash);
});
test('contradictory execution identity cannot cross scopes',async()=>{
  for(const order of [[meta,full],[full,meta]]){
    const s=setup();await persistReceipt(s.db,order[0]);
    for(const patch of [{commit_sha:'d'.repeat(40)},{repository:'AIFreedomTrustFederation/VPS'},{workflow_run_id:'124'}])assert.equal((await persistReceipt(s.db,{...order[1],...patch})).state,'conflict');
    assert.equal(count(s,METADATA_TABLE)+count(s,ACCEPTANCE_TABLE),1);
  }
});
test('historical metadata or acceptance remains immutable, permits independent other scope',async()=>{
  for(const [old,next] of [[meta,full],[full,meta]]){
    const s=setup({legacy:[old]});assert.equal((await persistReceipt(s.db,old)).created,false);
    assert.equal((await persistReceipt(s.db,{...old,evidence_hash:'e'.repeat(64)})).state,'conflict');
    assert.equal((await persistReceipt(s.db,next)).created,true);
    assert.deepEqual({...s.sql.prepare('SELECT '+FIELDS.join(',')+' FROM verification_receipts').get()},old);
    assert.equal(count(s,METADATA_TABLE)+count(s,ACCEPTANCE_TABLE),1);
  }
});
test('legacy unknown outcome never implicitly promoted',async()=>{
  const s=setup({legacy:[{...full,outcome:'submitted',evidence_hash:null}]});
  for(const r of [full,meta])assert.equal((await persistReceipt(s.db,r)).state,'conflict');
  assert.equal(count(s,METADATA_TABLE)+count(s,ACCEPTANCE_TABLE),0);
});
test('legacy identity mismatch blocks new scope',async()=>{
  const s=setup({legacy:[meta]});assert.equal((await persistReceipt(s.db,{...full,commit_sha:'e'.repeat(40)})).state,'conflict');assert.equal(count(s,ACCEPTANCE_TABLE),0);
});
test('lost acknowledgment safely retries exact persisted payload',async()=>{
  const s=setup({mode:'lost_ack'});await assert.rejects(persistReceipt(s.db,meta),/d1_write_unconfirmed/);
  assert.equal((await persistReceipt(s.db,meta)).created,false);assert.equal(count(s,METADATA_TABLE),1);
});
test('missing binding, migration or malformed result fail closed',async()=>{
  await assert.rejects(persistReceipt(undefined,full),/d1_binding_missing/);
  for(const opts of [{mode:'unavailable'},{mode:'bad_result'},{migrate:false}])await assert.rejects(persistReceipt(setup(opts).db,full),/d1_write_unconfirmed/);
});
test('invalid and pending receipts rejected before database access',async()=>{
  for(const patch of [{outcome:'pending'},{evidence_hash:'bad'},{repository:'other/repo'},{workflow_run_id:'0'},{verified_at:'2026-02-30T09:00:00.000Z'},{extra:true}])await assert.rejects(persistReceipt(undefined,{...full,...patch}),/invalid_receipt/);
});
test('same-scope receipt ID collision fails without overwriting',async()=>{
  const s=setup();await persistReceipt(s.db,full);await assert.rejects(persistReceipt(s.db,{...full,execution_id:'execution-2'}),/d1_write_unconfirmed/);assert.equal(count(s,ACCEPTANCE_TABLE),1);
});
test('scope constraint and additive migration preserve existing schema',()=>{
  const s=setup({legacy:[meta]});
  assert.throws(()=>s.sql.prepare('INSERT INTO '+METADATA_TABLE+' ('+FIELDS.join(',')+') VALUES (?,?,?,?,?,?,?,?)').run(...FIELDS.map(k=>full[k])));
  assert.equal(count(s,'verification_receipts'),1);assert.equal(count(s,METADATA_TABLE),0);
  const fresh=new DatabaseSync(':memory:');fresh.exec(schema);
  assert.equal(fresh.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN (?,?)").get(METADATA_TABLE,ACCEPTANCE_TABLE).n,2);
});

test('legacy same-scope ID cannot be reused by another execution',async()=>{
  const s=setup({legacy:[full]});
  assert.equal((await persistReceipt(s.db,{...full,execution_id:'execution-2'})).state,'conflict');
  assert.equal(count(s,ACCEPTANCE_TABLE),0);
  assert.equal(count(s,'verification_receipts'),1);
});
