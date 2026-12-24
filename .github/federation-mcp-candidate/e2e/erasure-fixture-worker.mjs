// Test-only Worker entry; never part of wrangler.toml or production bundle.
import gateway, { AccountStore as RealAccountStore, WorkspaceStore as RealWorkspaceStore } from '../src/index.js';

export default gateway;

export class AccountStore extends RealAccountStore {
  async fetch(req) {
    if (new URL(req.url).pathname === '/fixture-erasure-status') {
      const { accountId } = await req.json();
      const row = this.ctx.storage.sql.exec(
        'SELECT state, attempts, confirmed_at FROM workspace_erasure_v1 WHERE account_id = ?', accountId
      ).toArray()[0];
      return Response.json(row ?? null);
    }
    return super.fetch(req);
  }
}

export class WorkspaceStore extends RealWorkspaceStore {
  async dispatch(req) {
    if (new URL(req.url).pathname === '/fixture-erasure-status') {
      return Response.json({
        tombstoned: !!this.ctx.storage.sql.exec('SELECT singleton FROM workspace_purge_v1 WHERE singleton = 1').toArray()[0],
        books: this.ctx.storage.sql.exec('SELECT COUNT(*) AS n FROM books_v1').toArray()[0].n,
      });
    }
    const body = await req.clone().json();
    // Reject only the real purge call during the first runtime. The real
    // AccountStore must persist the pending request and retry on its alarm.
    if (body.method === 'purge' && this.env.ERASURE_FIXTURE_FAIL_PURGE === '1') {
      return Response.json({ code: 'fixture_fault' }, { status: 503 });
    }
    return super.dispatch(req);
  }
}
