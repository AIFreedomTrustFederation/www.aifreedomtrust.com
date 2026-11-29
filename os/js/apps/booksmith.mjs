// BookSmith Reader: read-only BookSmith-Federation-OS documentation, pinned
// and SHA-256 verified (same reader as the Covenant Library).
import { mountReader } from './library.mjs';
import { loadCollection } from '../collection.mjs';
import { escapeHtml } from '../markdown.mjs';

export async function mount(body, ctx) {
  let idx;
  try { idx = await loadCollection(ctx, 'booksmith'); } catch (e) {
    body.innerHTML = `<div class="app-error" role="alert">BookSmith collection could not be loaded: ${escapeHtml(e.message)}</div>`; return;
  }
  await mountReader(body, ctx, idx);
  body.querySelector('.lib-side')?.insertAdjacentHTML('afterbegin', '<p class="ro-note">Read-only. Editing and publishing are not part of this preview.</p>');
}
