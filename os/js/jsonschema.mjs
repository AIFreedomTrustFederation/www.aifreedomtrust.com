// Small JSON Schema (2020-12 subset) validator for read-only checks in the
// browser. Supports local $ref (#/$defs/…, #/definitions/…), type, enum, const,
// required, properties, additionalProperties, patternProperties, items,
// prefixItems, minItems, maxItems, uniqueItems, minLength, maxLength, pattern,
// format (reported, not enforced), minimum, maximum, exclusiveMinimum,
// exclusiveMaximum, anyOf, oneOf, allOf, not. Unknown keywords are ignored.
const TYPES = {
  string: (v) => typeof v === 'string', boolean: (v) => typeof v === 'boolean', null: (v) => v === null,
  number: (v) => typeof v === 'number' && Number.isFinite(v), integer: (v) => Number.isInteger(v),
  array: Array.isArray, object: (v) => v !== null && typeof v === 'object' && !Array.isArray(v),
};

export function resolveRef(root, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#')) throw new Error(`only local $ref is supported: ${ref}`);
  let node = root;
  for (const raw of ref.slice(1).split('/').filter(Boolean)) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (node == null || !(key in node)) throw new Error(`unresolvable $ref ${ref}`);
    node = node[key];
  }
  return node;
}

export function validate(instance, schema, root = schema, path = '$', depth = 0) {
  const errs = [];
  if (depth > 64) return [`${path}: schema nesting too deep`];
  if (schema === true || schema === undefined) return errs;
  if (schema === false) return [`${path}: not allowed`];
  if (schema.$ref) {
    errs.push(...validate(instance, resolveRef(root, schema.$ref), root, path, depth + 1));
  }
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => TYPES[t]?.(instance))) return [...errs, `${path}: expected ${types.join(' or ')}`];
  }
  if ('const' in schema && JSON.stringify(instance) !== JSON.stringify(schema.const)) errs.push(`${path}: must equal ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(instance))) errs.push(`${path}: must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}`);
  if (typeof instance === 'string') {
    if (schema.minLength != null && [...instance].length < schema.minLength) errs.push(`${path}: shorter than ${schema.minLength}`);
    if (schema.maxLength != null && [...instance].length > schema.maxLength) errs.push(`${path}: longer than ${schema.maxLength}`);
    if (schema.pattern) { try { if (!new RegExp(schema.pattern, 'u').test(instance)) errs.push(`${path}: does not match ${schema.pattern}`); } catch { /* invalid pattern in schema: skip */ } }
  }
  if (typeof instance === 'number') {
    if (schema.minimum != null && instance < schema.minimum) errs.push(`${path}: below minimum ${schema.minimum}`);
    if (schema.maximum != null && instance > schema.maximum) errs.push(`${path}: above maximum ${schema.maximum}`);
    if (schema.exclusiveMinimum != null && instance <= schema.exclusiveMinimum) errs.push(`${path}: must be > ${schema.exclusiveMinimum}`);
    if (schema.exclusiveMaximum != null && instance >= schema.exclusiveMaximum) errs.push(`${path}: must be < ${schema.exclusiveMaximum}`);
  }
  if (Array.isArray(instance)) {
    if (schema.minItems != null && instance.length < schema.minItems) errs.push(`${path}: needs at least ${schema.minItems} items`);
    if (schema.maxItems != null && instance.length > schema.maxItems) errs.push(`${path}: at most ${schema.maxItems} items`);
    if (schema.uniqueItems && new Set(instance.map((x) => JSON.stringify(x))).size !== instance.length) errs.push(`${path}: items must be unique`);
    const prefix = schema.prefixItems || [];
    instance.forEach((item, i) => {
      const s = i < prefix.length ? prefix[i] : schema.items;
      if (s !== undefined) errs.push(...validate(item, s, root, `${path}[${i}]`, depth + 1));
    });
  }
  if (TYPES.object(instance)) {
    for (const k of schema.required || []) if (!(k in instance)) errs.push(`${path}: missing required "${k}"`);
    const props = schema.properties || {};
    const pats = Object.entries(schema.patternProperties || {});
    for (const [k, v] of Object.entries(instance)) {
      let matched = false;
      if (k in props) { matched = true; errs.push(...validate(v, props[k], root, `${path}.${k}`, depth + 1)); }
      for (const [re, s] of pats) { try { if (new RegExp(re, 'u').test(k)) { matched = true; errs.push(...validate(v, s, root, `${path}.${k}`, depth + 1)); } } catch { /* skip */ } }
      if (!matched && schema.additionalProperties !== undefined) {
        if (schema.additionalProperties === false) errs.push(`${path}: unexpected property "${k}"`);
        else errs.push(...validate(v, schema.additionalProperties, root, `${path}.${k}`, depth + 1));
      }
    }
  }
  if (schema.allOf) schema.allOf.forEach((s) => errs.push(...validate(instance, s, root, path, depth + 1)));
  if (schema.anyOf && !schema.anyOf.some((s) => validate(instance, s, root, path, depth + 1).length === 0)) errs.push(`${path}: does not match any allowed form`);
  if (schema.oneOf && schema.oneOf.filter((s) => validate(instance, s, root, path, depth + 1).length === 0).length !== 1) errs.push(`${path}: must match exactly one allowed form`);
  if (schema.not && validate(instance, schema.not, root, path, depth + 1).length === 0) errs.push(`${path}: matches a forbidden form`);
  return errs;
}

// Flatten a schema into rows for display: [{path, type, required, description, enum}]
export function outline(schema, root = schema, prefix = '', depth = 0, seen = new Set()) {
  const rows = [];
  if (!schema || typeof schema !== 'object' || depth > 6) return rows;
  let s = schema;
  if (s.$ref) { if (seen.has(s.$ref)) return [{ path: prefix || '(root)', type: `↺ ${s.$ref}`, required: false }]; seen = new Set(seen).add(s.$ref); try { s = { ...resolveRef(root, s.$ref), ...s }; } catch { return rows; } }
  const req = new Set(s.required || []);
  for (const [k, v0] of Object.entries(s.properties || {})) {
    let v = v0;
    const ref = v0?.$ref;
    if (ref) { try { v = { ...resolveRef(root, ref), ...v0 }; } catch { /* keep */ } }
    const type = Array.isArray(v?.type) ? v.type.join('|') : v?.type || (ref ? ref.split('/').pop() : v?.anyOf || v?.oneOf ? 'union' : 'any');
    const path = prefix ? `${prefix}.${k}` : k;
    rows.push({ path, type, required: req.has(k), description: v?.description || '', enum: v?.enum || null, depth });
    if (v?.type === 'object' || v?.properties) rows.push(...outline(v, root, path, depth + 1, ref ? new Set(seen).add(ref) : seen));
    if (v?.type === 'array' && v.items) rows.push(...outline(v.items, root, `${path}[]`, depth + 1, seen));
  }
  return rows;
}
