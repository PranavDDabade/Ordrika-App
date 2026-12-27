import { prisma } from '../../config/db.js';
import { isUniqueViolation } from '../../utils/prismaErrors.js';
import { listEntitlements } from '../../utils/planFeatures.js';

const entitlements = (levels) =>
  listEntitlements({ entitlements: Object.entries(levels).map(([key, level]) => ({ key, level })) });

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

export async function ensureDefaultPlans() {
  const settings = await prisma.billingSettings.upsert({
    where: { key: 'billing' },
    create: { key: 'billing' },
    update: {},
  });
  if (settings.defaultPlansSeededAt) return false;

  for (const plan of DEFAULT_PLANS) {
    const taken = await prisma.subscriptionPlan.findFirst({
      where: { OR: [{ slug: plan.slug }, { name: plan.name }] },
      select: { id: true },
    });
    if (taken) continue;
    try {
      await prisma.subscriptionPlan.create({ data: plan });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
    }
  }
  await prisma.billingSettings.update({
    where: { key: 'billing' },
    data: { defaultPlansSeededAt: new Date() },
  });
  return true;
}
