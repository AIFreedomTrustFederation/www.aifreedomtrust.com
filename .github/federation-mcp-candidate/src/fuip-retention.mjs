// Called inside existing account deletion transaction and on account-store open.
const TABLES=['fuip_grants_v1','fuip_replay_v1','fuip_refresh_v1','fuip_memberships_v1','fuip_subjects_v1'];
function exists(sql,table){return sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name=?",table).toArray().length===1;}
export function purgeFuipAccount(sql,subject){
 for(const table of TABLES) if(exists(sql,table)) sql.exec(`DELETE FROM ${table} WHERE account_id=?`,subject);
}
export function pruneFuipRetention(sql,now){
 for(const table of TABLES) if(exists(sql,table)){
  sql.exec(`DELETE FROM ${table} WHERE account_id IN (SELECT id FROM accounts_v1 WHERE deleted_at IS NOT NULL)`);
  if(table!=='fuip_memberships_v1'&&table!=='fuip_subjects_v1')sql.exec(`DELETE FROM ${table} WHERE expires_ms<=?`,now);
 }
}
