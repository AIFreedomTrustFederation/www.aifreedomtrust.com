import {test} from 'node:test';
import {persistReceipt,INSERT,SELECT,FIELDS} from '../src/d1-receipt.mjs';
const fixture={"id":"receipt-1","execution_id":"execution-1","repository":"AIFreedomTrustFederation/www.aifreedomtrust.com","commit_sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","workflow_run_id":"123","outcome":"verified_success","verified_at":"2026-12-07T09:00:00.000Z","evidence_hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"};
function fakeDB(initial=[],mode="normal"){
  const rows=new Map(initial.map(r=>[r.execution_id,{...r}]));let lost=false;
  return {rows,prepare(sql){return {bind(...args){return {sql,args};}};},async batch(stmts){
    if(mode==="unavailable")throw new Error("offline");
    if(mode==="bad_result")return [];
    if(stmts.length!==2||stmts[0].sql!==INSERT||stmts[1].sql!==SELECT)throw new Error("unexpected statements");
    const row=Object.fromEntries(FIELDS.map((k,i)=>[k,stmts[0].args[i]]));let changes=0;
    if(!rows.has(row.execution_id)){
      if([...rows.values()].some(x=>x.id===row.id))throw new Error("primary key conflict");
      rows.set(row.execution_id,row);changes=1;
    }
    if(mode==="lost_ack"&&!lost){lost=true;throw new Error("response lost after commit");}
    return [{success:true,meta:{changes},results:[]},{success:true,results:rows.has(stmts[1].args[0])?[{...rows.get(stmts[1].args[0])}]:[]}];
  }};
}
const eq=(a,b)=>{if(a!==b)throw new Error(`expected ${b}; got ${a}`);};
const reject=async(fn,msg)=>{try{await fn();}catch(e){if(e.message===msg)return;throw e;}throw new Error("expected rejection");};
test("first insert and identical retry",async()=>{const db=fakeDB();eq((await persistReceipt(db,fixture)).created,true);const retry=await persistReceipt(db,fixture);eq(retry.state,"persisted");eq(retry.created,false);eq(db.rows.size,1);});
test("conflicting evidence and stable verification timestamp",async()=>{const db=fakeDB([fixture]);for(const patch of [{evidence_hash:"c".repeat(64)},{commit_sha:"d".repeat(40)},{verified_at:"2026-12-07T09:01:00.000Z"},{id:"different"}])eq((await persistReceipt(db,{...fixture,...patch})).state,"conflict");eq(db.rows.get(fixture.execution_id).evidence_hash,fixture.evidence_hash);});
test("historical unverified row is not promoted",async()=>{const db=fakeDB([{...fixture,outcome:"submitted",evidence_hash:null}]);eq((await persistReceipt(db,fixture)).state,"conflict");eq(db.rows.get(fixture.execution_id).outcome,"submitted");});
test("lost acknowledgment safely retries exact persisted payload",async()=>{const db=fakeDB([],"lost_ack");await reject(()=>persistReceipt(db,fixture),"d1_write_unconfirmed");eq((await persistReceipt(db,fixture)).created,false);eq(db.rows.size,1);});
test("missing binding and unsuccessful batch fail closed",async()=>{await reject(()=>persistReceipt(undefined,fixture),"d1_binding_missing");for(const mode of ["unavailable","bad_result"])await reject(()=>persistReceipt(fakeDB([],mode),fixture),"d1_write_unconfirmed");});
test("invalid and pending receipts rejected before database access",async()=>{for(const patch of [{outcome:"pending"},{evidence_hash:"bad"},{repository:"other/repo"},{workflow_run_id:"0"},{verified_at:"2026-02-30T09:00:00.000Z"},{extra:true}])await reject(()=>persistReceipt(undefined,{...fixture,...patch}),"invalid_receipt");});
test("primary key collision remains unconfirmed without overwriting",async()=>{const db=fakeDB([fixture]);await reject(()=>persistReceipt(db,{...fixture,execution_id:"execution-2"}),"d1_write_unconfirmed");eq(db.rows.size,1);});

test("scoped metadata receipt retains distinct outcome",async()=>{const db=fakeDB();const r={...fixture,outcome:"verified_run_metadata"};eq((await persistReceipt(db,r)).state,"persisted");eq(db.rows.get(r.execution_id).outcome,"verified_run_metadata");eq((await persistReceipt(db,fixture)).state,"conflict");});
