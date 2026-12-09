import test from 'node:test';
import assert from 'node:assert/strict';
import { toolsList, TOOL_NAMES } from '../src/tools.mjs';

test('all review-facing Booksmith tools declare explicit boolean safety hints', () => {
  const tools = toolsList();
  assert.equal(tools.length, TOOL_NAMES.length);
  assert.equal(new Set(tools.map(t => t.name)).size, tools.length);
  for (const t of tools) {
    for (const hint of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) {
      assert.equal(typeof t.annotations[hint], 'boolean', t.name + ' ' + hint);
    }
    assert.equal(t.annotations.openWorldHint, false, t.name);
    if (t.annotations.readOnlyHint) assert.equal(t.annotations.destructiveHint, false, t.name);
    assert.ok(t.annotations.requiredScopes.length, t.name);
  }
});
test('overwrites, revision decisions, citation removals and image replacement are conservatively classified', () => {
  const tools = new Map(toolsList().map(t => [t.name,t.annotations]));
  for (const n of ['save_chapter','accept_revision','reject_revision','manage_citations','attach_figure_image']) {
    const a=tools.get('booksmith.'+n);
    assert.equal(a.readOnlyHint,false,n);
    assert.equal(a.destructiveHint,true,n);
  }
  for (const n of ['create_book','create_chapter','propose_revision','request_export']) {
    const a=tools.get('booksmith.'+n);
    assert.equal(a.readOnlyHint,false,n);
    assert.equal(a.destructiveHint,false,n);
  }
  for (const n of ['list_books','get_chapter','review_revision','download_export']) assert.equal(tools.get('booksmith.'+n).readOnlyHint,true,n);
});
