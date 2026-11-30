// Ephemeral browser-owned context. No localStorage, gateway journal or cross-window sharing.
const bytes = text => new TextEncoder().encode(text).length;
export const MAX_PAIRS = 8;
export const HISTORY_BYTES = 1024;
const PAIR_OVERHEAD = 64;

export function createSessionContext() {
  let enabled = false;
  let pairs = [];
  let epoch = 0;
  const clear = () => { pairs = []; epoch++; };
  return {
    get enabled() { return enabled; },
    get size() { return pairs.length; },
    setEnabled(value) {
      if (value === true && !enabled) { clear(); enabled = true; }
      else if (value !== true && enabled) { enabled = false; clear(); }
    },
    clear,
    reset() { enabled = false; clear(); },
    plan(prompt, { attachment = false } = {}) {
      const selected = [];
      // Existing gateway owns real model admission. This is only an additional history cap,
      // not a tokenizer or a claim about the model's context size.
      let remaining = Math.max(0, HISTORY_BYTES - bytes(prompt));
      if (enabled && !attachment) {
        for (let i = pairs.length - 1; i >= 0; i--) {
          const p = pairs[i];
          if (p.cost > remaining) break;
          selected.unshift(p);
          remaining -= p.cost;
        }
      }
      return { epoch, enabled, attachment, included: selected.length,
        messages: [...selected.flatMap(p => [{ role: 'user', content: p.user },
          { role: 'assistant', content: p.assistant }]), { role: 'user', content: prompt }] };
    },
    record(plan, user, result, authorized) {
      if (!enabled || !plan.enabled || plan.epoch !== epoch || authorized !== true) return false;
      if (plan.attachment || result?.stopped || result?.interrupted || typeof result?.text !== 'string' || !result.text.trim()) {
        clear(); // never splice retained context across an omitted exchange
        return false;
      }
      const cost = bytes(user) + bytes(result.text) + PAIR_OVERHEAD;
      if (cost > HISTORY_BYTES) { clear(); return false; }
      pairs.push({ user, assistant: result.text, cost });
      while (pairs.length > MAX_PAIRS || pairs.reduce((n,p) => n + p.cost, 0) > HISTORY_BYTES) pairs.shift();
      return true;
    },
  };
}
