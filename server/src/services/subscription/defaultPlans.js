import { BillingSettings } from '../../models/BillingSettings.js';
import { SubscriptionPlan } from '../../models/SubscriptionPlan.js';
import { listEntitlements } from '../../utils/planFeatures.js';

const entitlements = (levels) =>
  listEntitlements({ entitlements: Object.entries(levels).map(([key, level]) => ({ key, level })) });

/** Starting plans. After the first run the database is the source of truth. */
export const DEFAULT_PLANS = Object.freeze([
  {
    name: 'Starter',
    slug: 'starter',
    monthlyPricePaise: 49900,
    yearlyPricePaise: 499900,
    tagline: 'For a new neighborhood favorite.',
    description: 'QR ordering, menu, kitchen and waiter screens with basic reports.',
    features: [],
    entitlements: entitlements({ sales_reports: 'basic', analytics: 'basic' }),
    isFeatured: false,
  },
  {
    name: 'Professional',
    slug: 'professional',
    monthlyPricePaise: 99900,
    yearlyPricePaise: 999900,
    tagline: 'For a cafe finding its flow.',
    description: 'Everything in Starter plus advanced reports, AI features and priority support.',
    features: [],
    entitlements: entitlements({
      sales_reports: 'advanced',
      analytics: 'advanced',
      ai_automation: 'on',
      ai_insights: 'basic',
      priority_support: 'on',
    }),
    isFeatured: true,
  },
  {
    name: 'Enterprise',
    slug: 'enterprise',
    monthlyPricePaise: 199900,
    yearlyPricePaise: 1999900,
    tagline: 'For teams ready for what’s next.',
    description: 'Everything in Professional plus multi-branch support and advanced AI insights.',
    features: [],
    entitlements: entitlements({
      sales_reports: 'advanced',
      analytics: 'advanced',
      ai_automation: 'on',
      ai_insights: 'advanced',
      multi_branch: 'on',
      priority_support: 'on',
    }),
    isFeatured: false,
  },
]);

/** Adds the starting plans once per database. Existing plans are never changed. */
export async function ensureDefaultPlans() {
  const settings = await BillingSettings.findOneAndUpdate(
    { key: 'billing' },
    { $setOnInsert: { key: 'billing' } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  if (settings.defaultPlansSeededAt) return false;

  for (const plan of DEFAULT_PLANS) {
    const taken = await SubscriptionPlan.exists({ $or: [{ slug: plan.slug }, { name: plan.name }] });
    if (taken) continue;
    try {
      await SubscriptionPlan.create(plan);
    } catch (err) {
      if (err?.code !== 11000) throw err; // another server instance added it first
    }
  }
  await BillingSettings.updateOne({ key: 'billing' }, { $set: { defaultPlansSeededAt: new Date() } });
  return true;
}
