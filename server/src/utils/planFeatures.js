/**
 * Features a plan can switch on or off. Levels: 'off' | 'on' | 'basic' | 'advanced'.
 * Super admins may add their own features to a plan; those are stored next to these.
 */
export const FEATURE_CATALOG = Object.freeze([
  { key: 'qr_ordering', label: 'QR ordering', levels: ['off', 'on'], defaultLevel: 'on' },
  { key: 'menu_management', label: 'Menu management', levels: ['off', 'on'], defaultLevel: 'on' },
  { key: 'order_management', label: 'Order management', levels: ['off', 'on'], defaultLevel: 'on' },
  { key: 'kitchen_dashboard', label: 'Kitchen dashboard', levels: ['off', 'on'], defaultLevel: 'on' },
  { key: 'waiter_dashboard', label: 'Waiter dashboard', levels: ['off', 'on'], defaultLevel: 'on' },
  { key: 'sales_reports', label: 'Sales reports', levels: ['off', 'basic', 'advanced'], defaultLevel: 'basic' },
  { key: 'analytics', label: 'Analytics', levels: ['off', 'basic', 'advanced'], defaultLevel: 'basic' },
  { key: 'ai_automation', label: 'AI automation', levels: ['off', 'on'], defaultLevel: 'off' },
  { key: 'ai_insights', label: 'AI insights', levels: ['off', 'basic', 'advanced'], defaultLevel: 'off' },
  { key: 'multi_branch', label: 'Multi-branch support', levels: ['off', 'on'], defaultLevel: 'off' },
  { key: 'priority_support', label: 'Priority support', levels: ['off', 'on'], defaultLevel: 'off' },
]);

export const FEATURE_LEVELS = Object.freeze(['off', 'on', 'basic', 'advanced']);

const LEVEL_RANK = { off: 0, basic: 1, on: 2, advanced: 2 };
const catalogByKey = new Map(FEATURE_CATALOG.map((f) => [f.key, f]));

function invalid(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

export function levelSatisfies(level, required = 'on') {
  return (LEVEL_RANK[level] ?? 0) >= (LEVEL_RANK[required] ?? 1) && level !== 'off';
}

/** Validates an entitlement list from the client and returns it as [{ key, label, level }]. */
export function normalizeEntitlements(input) {
  if (!Array.isArray(input)) throw invalid('entitlements must be an array.');
  if (input.length > 60) throw invalid('A plan can have at most 60 features.');
  const seen = new Set();
  return input.map((raw) => {
    const key = String(raw?.key || '').trim().toLowerCase();
    if (!/^[a-z0-9_]{2,40}$/.test(key)) {
      throw invalid('Feature keys may use lowercase letters, numbers and underscores (2-40).');
    }
    if (seen.has(key)) throw invalid(`Feature "${key}" is listed twice.`);
    seen.add(key);
    const known = catalogByKey.get(key);
    const label = known ? known.label : String(raw?.label || '').trim();
    if (!label || label.length > 60) throw invalid(`Feature "${key}" needs a label (1-60 characters).`);
    const level = String(raw?.level || '').trim();
    if (!(known ? known.levels : FEATURE_LEVELS).includes(level)) {
      throw invalid(`"${level}" is not a valid level for feature "${key}".`);
    }
    return { key, label, level };
  });
}

/** Full feature list of a plan. Catalog features the plan never mentions use their defaults. */
export function listEntitlements(plan) {
  const own = new Map((plan?.entitlements || []).map((e) => [e.key, e]));
  const known = FEATURE_CATALOG.map((f) => ({
    key: f.key,
    label: f.label,
    level: own.get(f.key)?.level || f.defaultLevel,
  }));
  const custom = [...own.values()]
    .filter((e) => !catalogByKey.has(e.key))
    .map((e) => ({ key: e.key, label: e.label, level: e.level }));
  return [...known, ...custom];
}

/** Every catalog feature at its highest level (free trial). */
export function listFullAccessEntitlements() {
  return FEATURE_CATALOG.map((f) => ({ key: f.key, label: f.label, level: f.levels[f.levels.length - 1] }));
}
