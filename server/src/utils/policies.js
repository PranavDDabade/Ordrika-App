/**
 * The policies a cafe owner agrees to. The browser and the server keep identical copies.
 *
 * Changing a policy in a way that matters means changing its version here: every owner is then asked
 * to read and accept it again. Old acceptances stay on record.
 */
export const POLICIES = Object.freeze([
  { id: 'terms', path: '/legal/terms', title: 'Terms and Conditions', version: 'draft-1' },
  { id: 'privacy', path: '/legal/privacy', title: 'Privacy Policy', version: 'draft-1' },
  { id: 'refunds', path: '/legal/refunds', title: 'Refund and Cancellation Policy', version: 'draft-1' },
  { id: 'billing', path: '/legal/billing', title: 'Subscription and Billing Policy', version: 'draft-1' },
]);

/** What the browser sends when the owner ticks the box: the versions they were shown. */
export const currentPolicyVersions = () =>
  Object.fromEntries(POLICIES.map((policy) => [policy.id, policy.version]));
