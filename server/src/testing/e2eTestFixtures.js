import mongoose from 'mongoose';
import { Cafe } from '../models/Cafe.js';
import { User } from '../models/User.js';
import { Category } from '../models/Category.js';
import { MenuItem } from '../models/MenuItem.js';
import { Table } from '../models/Table.js';
import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { AssistanceRequest } from '../models/AssistanceRequest.js';
import { SubscriptionPlan } from '../models/SubscriptionPlan.js';
import { Subscription } from '../models/Subscription.js';
import { Invoice } from '../models/Invoice.js';
import { SecurityEvent } from '../models/SecurityEvent.js';
import { Counter } from '../models/Counter.js';

export const E2E_FIXTURE_SPEC = Object.freeze({
  planSlugs: ['e2e-starter', 'e2e-pro'],
  cafeSlugs: ['e2e-cedar-roasters', 'e2e-birch-espresso'],
  platformUsers: [
    {
      name: 'E2E Super Admin',
      email: 'e2e-superadmin@cafeflow-test.local',
      role: 'super_admin',
    },
    {
      name: 'E2E Support Admin',
      email: 'e2e-support@cafeflow-test.local',
      role: 'support_admin',
    },
  ],
  cafes: [
    {
      slug: 'e2e-cedar-roasters',
      name: 'E2E Cedar Roasters',
      planSlug: 'e2e-pro',
      taxRateBps: 500,
      location: 'Austin, TX',
      address: '410 Congress Ave, Austin, TX 78701',
      contactEmail: 'hello@e2e-cedar.test.local',
      timezone: 'America/Chicago',
      businessHours: {
        weekday: '7:00 am – 9:00 pm',
        weekend: '8:00 am – 10:00 pm',
      },
      staff: [
        { name: 'Cedar Owner', email: 'owner@e2e-cedar.test.local', role: 'owner', status: 'Active' },
        { name: 'Cedar Manager', email: 'manager@e2e-cedar.test.local', role: 'manager', status: 'Active' },
        { name: 'Cedar Kitchen', email: 'kitchen@e2e-cedar.test.local', role: 'kitchen', status: 'On shift' },
        { name: 'Cedar Waiter', email: 'waiter@e2e-cedar.test.local', role: 'waiter', status: 'On shift' },
      ],
      categories: [
        { name: 'Breakfast & Toast', slug: 'e2e-breakfast-toast', displayOrder: 1, visibility: 'Published' },
        { name: 'Specialty Coffee', slug: 'e2e-specialty-coffee', displayOrder: 2, visibility: 'Published' },
        { name: 'Hidden Seasonal', slug: 'e2e-hidden-seasonal', displayOrder: 3, visibility: 'Hidden' },
      ],
      menuItems: [
        {
          slug: 'e2e-cedar-avocado-toast',
          categorySlug: 'e2e-breakfast-toast',
          name: 'E2E Avocado Sourdough',
          description: 'Avocado · chili crisp · sourdough',
          fullDescription: 'E2E fixture sourdough toast with poached egg and herbs.',
          pricePaise: 32000,
          imageUrl: '/assets/images/dishes/avocado-toast.png',
          availability: 'Available',
          isPopular: true,
          badges: [{ label: 'Vegetarian', tone: 'secondary' }],
          addOns: [
            { id: 'extra-egg', label: 'Extra poached egg', pricePaise: 5000 },
            { id: 'truffle-oil', label: 'Truffle drizzle', pricePaise: 7500 },
          ],
        },
        {
          slug: 'e2e-cedar-oat-latte',
          categorySlug: 'e2e-specialty-coffee',
          name: 'E2E Iced Oat Latte',
          description: 'Double espresso · oat milk',
          fullDescription: 'E2E fixture double-shot espresso over oat milk.',
          pricePaise: 24000,
          imageUrl: '/assets/images/dishes/iced-oat-latte.png',
          availability: 'Available',
          isPopular: true,
          badges: [{ label: 'Dairy-free', tone: 'secondary' }],
          addOns: [{ id: 'extra-shot', label: 'Extra espresso shot', pricePaise: 6000 }],
        },
        {
          slug: 'e2e-cedar-harvest-bowl',
          categorySlug: 'e2e-breakfast-toast',
          name: 'E2E Harvest Quinoa Bowl',
          description: 'Quinoa · greens · tahini',
          fullDescription: 'E2E fixture warm harvest bowl with roasted greens.',
          pricePaise: 36000,
          imageUrl: '/assets/images/dishes/harvest-bowl.png',
          availability: 'Available',
          isPopular: false,
          badges: [{ label: 'Plant-based', tone: 'secondary' }],
          addOns: [],
        },
        {
          slug: 'e2e-cedar-soldout-tart',
          categorySlug: 'e2e-breakfast-toast',
          name: 'E2E Sold Out Fig Tart',
          description: 'Limited batch',
          fullDescription: 'Used to verify sold-out rejection.',
          pricePaise: 21000,
          imageUrl: '/assets/images/dishes/avocado-toast.png',
          availability: 'Sold out',
          isPopular: false,
          badges: [],
          addOns: [],
        },
      ],
      tables: [
        { number: '01', seats: 2, area: 'Main floor', qrToken: 'e2e-qr-e2e-cedar-roasters-table-01' },
        { number: '02', seats: 4, area: 'Main floor', qrToken: 'e2e-qr-e2e-cedar-roasters-table-02' },
        { number: '03', seats: 4, area: 'Main floor', qrToken: 'e2e-qr-e2e-cedar-roasters-table-03' },
        { number: '04', seats: 6, area: 'Patio', qrToken: 'e2e-qr-e2e-cedar-roasters-table-04' },
      ],
    },
    {
      slug: 'e2e-birch-espresso',
      name: 'E2E Birch Espresso',
      planSlug: 'e2e-starter',
      taxRateBps: 0,
      location: 'Portland, OR',
      address: '902 NW Couch St, Portland, OR 97209',
      contactEmail: 'hello@e2e-birch.test.local',
      timezone: 'America/Los_Angeles',
      businessHours: {
        weekday: '7:30 am – 7:00 pm',
        weekend: '8:30 am – 8:00 pm',
      },
      staff: [
        { name: 'Birch Owner', email: 'owner@e2e-birch.test.local', role: 'owner', status: 'Active' },
        { name: 'Birch Manager', email: 'manager@e2e-birch.test.local', role: 'manager', status: 'Active' },
        { name: 'Birch Kitchen', email: 'kitchen@e2e-birch.test.local', role: 'kitchen', status: 'On shift' },
        { name: 'Birch Waiter', email: 'waiter@e2e-birch.test.local', role: 'waiter', status: 'On shift' },
      ],
      categories: [
        { name: 'Espresso Bar', slug: 'e2e-birch-espresso-bar', displayOrder: 1, visibility: 'Published' },
        { name: 'Morning Plates', slug: 'e2e-birch-morning-plates', displayOrder: 2, visibility: 'Published' },
      ],
      menuItems: [
        {
          slug: 'e2e-birch-cortado',
          categorySlug: 'e2e-birch-espresso-bar',
          name: 'E2E Birch Cortado',
          description: 'Double ristretto · steamed milk',
          fullDescription: 'E2E tenant-isolation coffee fixture.',
          pricePaise: 19000,
          imageUrl: '/assets/images/dishes/iced-oat-latte.png',
          availability: 'Available',
          isPopular: true,
          badges: [],
          addOns: [{ id: 'oat-upgrade', label: 'Oat milk', pricePaise: 3000 }],
        },
        {
          slug: 'e2e-birch-granola',
          categorySlug: 'e2e-birch-morning-plates',
          name: 'E2E Maple Granola Bowl',
          description: 'Toasted oats · seasonal fruit',
          fullDescription: 'E2E tenant-isolation food fixture.',
          pricePaise: 26000,
          imageUrl: '/assets/images/dishes/harvest-bowl.png',
          availability: 'Available',
          isPopular: false,
          badges: [],
          addOns: [],
        },
      ],
      tables: [
        { number: '01', seats: 2, area: 'Main floor', qrToken: 'e2e-qr-e2e-birch-espresso-table-01' },
        { number: '02', seats: 4, area: 'Patio', qrToken: 'e2e-qr-e2e-birch-espresso-table-02' },
      ],
    },
  ],
});

/**
 * Seeds isolated E2E test fixtures into the currently connected test MongoDB database.
 * Caller must enforce testEnvGuard prior to connecting.
 */
export async function seedE2EFixtures({ password } = {}) {
  const fixturePassword = String(password || process.env.E2E_FIXTURE_PASSWORD || '').trim();
  if (!fixturePassword || fixturePassword.length < 8) {
    throw new Error('E2E_FIXTURE_PASSWORD (min 8 chars) is required to seed isolated E2E fixtures.');
  }

  const dbName = mongoose.connection?.name || '';
  if (!dbName.toLowerCase().includes('test') || dbName.toLowerCase() === 'test') {
    throw new Error(`Refusing to seed E2E fixtures into non-isolated DB "${dbName}".`);
  }

  const passwordHash = await User.hashPassword(fixturePassword);

  // 1. Plans
  const planSpecs = [
    {
      name: 'E2E Starter',
      slug: 'e2e-starter',
      monthlyPricePaise: 490000,
      billingIntervalDays: 30,
      tagline: 'Isolated starter plan for E2E tests.',
      features: ['Up to 10 tables', 'QR ordering'],
      isFeatured: false,
      isActive: true,
    },
    {
      name: 'E2E Pro',
      slug: 'e2e-pro',
      monthlyPricePaise: 990000,
      billingIntervalDays: 30,
      tagline: 'Isolated pro plan for E2E tests.',
      features: ['Unlimited tables', 'Kitchen & Waiter apps', 'Analytics'],
      isFeatured: true,
      isActive: true,
    },
  ];

  const plansBySlug = {};
  for (const spec of planSpecs) {
    plansBySlug[spec.slug] = await SubscriptionPlan.findOneAndUpdate(
      { slug: spec.slug },
      { $set: spec },
      { new: true, upsert: true, runValidators: true }
    );
  }

  // 2. Platform users
  const platformUsers = [];
  for (const spec of E2E_FIXTURE_SPEC.platformUsers) {
    const userDoc = await User.findOneAndUpdate(
      { email: spec.email, cafeId: null },
      {
        $set: {
          name: spec.name,
          role: spec.role,
          status: 'Active',
          passwordHash,
          activeSessions: [],
        },
      },
      { new: true, upsert: true, runValidators: true }
    );
    platformUsers.push({ id: userDoc._id.toString(), email: userDoc.email, role: userDoc.role });
  }

  // 3. Two independent cafes + staff + categories + items + tables + subscriptions + invoices
  const cafesSummary = [];
  for (const cafeSpec of E2E_FIXTURE_SPEC.cafes) {
    const cafeDoc = await Cafe.findOneAndUpdate(
      { slug: cafeSpec.slug },
      {
        $set: {
          name: cafeSpec.name,
          slug: cafeSpec.slug,
          publicUrl: `${cafeSpec.slug}.cafeflow.test`,
          contactEmail: cafeSpec.contactEmail,
          location: cafeSpec.location,
          address: cafeSpec.address,
          timezone: cafeSpec.timezone,
          taxRateBps: cafeSpec.taxRateBps,
          status: 'Active',
          suspensionReason: '',
          suspendedAt: null,
          businessHours: cafeSpec.businessHours,
          preferences: {
            acceptNewOrders: true,
            tableService: true,
            guestCheckout: true,
            requireCustomerDetails: false,
            kitchenAutoAccept: false,
            soundAlerts: true,
            dailySummary: true,
          },
          wifiName: `${cafeSpec.slug}-guest`,
          openUntilLabel: 'Open until 9 pm',
          seasonalPromo: {
            title: 'Morning test special',
            subtitle: 'Freshly brewed for E2E verification',
          },
        },
      },
      { new: true, upsert: true, runValidators: true }
    );

    const plan = plansBySlug[cafeSpec.planSlug];
    const startDate = new Date();
    const renewalDate = new Date(startDate.getTime() + 30 * 24 * 60 * 60 * 1000);

    const subDoc = await Subscription.findOneAndUpdate(
      { cafeId: cafeDoc._id },
      {
        $set: {
          cafeId: cafeDoc._id,
          planId: plan._id,
          status: 'Active',
          startDate,
          renewalDate,
          billingDetails: { contactEmail: cafeSpec.contactEmail },
        },
      },
      { new: true, upsert: true, runValidators: true }
    );

    cafeDoc.subscriptionId = subDoc._id;
    await cafeDoc.save();

    const invoiceNum = `INV-E2E-${cafeSpec.slug.toUpperCase().replace(/[^A-Z0-9]/g, '')}`;
    await Invoice.findOneAndUpdate(
      { invoiceNumber: invoiceNum },
      {
        $set: {
          invoiceNumber: invoiceNum,
          cafeId: cafeDoc._id,
          subscriptionId: subDoc._id,
          planNameSnapshot: plan.name,
          amountPaise: plan.monthlyPricePaise,
          status: 'Paid',
          issuedAt: startDate,
        },
      },
      { new: true, upsert: true, runValidators: true }
    );

    // Staff
    const staffByRole = {};
    const staffSummary = [];
    for (const sSpec of cafeSpec.staff) {
      const sDoc = await User.findOneAndUpdate(
        { email: sSpec.email, cafeId: cafeDoc._id },
        {
          $set: {
            name: sSpec.name,
            role: sSpec.role,
            status: sSpec.status,
            passwordHash,
            activeSessions: [],
          },
        },
        { new: true, upsert: true, runValidators: true }
      );
      staffByRole[sSpec.role] = sDoc;
      staffSummary.push({ id: sDoc._id.toString(), email: sDoc.email, role: sDoc.role });
    }

    // Categories
    const categoriesBySlug = {};
    for (const cSpec of cafeSpec.categories) {
      categoriesBySlug[cSpec.slug] = await Category.findOneAndUpdate(
        { cafeId: cafeDoc._id, slug: cSpec.slug },
        { $set: { ...cSpec, cafeId: cafeDoc._id } },
        { new: true, upsert: true, runValidators: true }
      );
    }

    // Menu items
    const itemsSummary = [];
    for (const mSpec of cafeSpec.menuItems) {
      const { categorySlug, ...rest } = mSpec;
      const mDoc = await MenuItem.findOneAndUpdate(
        { cafeId: cafeDoc._id, slug: mSpec.slug },
        {
          $set: {
            ...rest,
            cafeId: cafeDoc._id,
            categoryId: categoriesBySlug[categorySlug]._id,
          },
        },
        { new: true, upsert: true, runValidators: true }
      );
      itemsSummary.push({
        id: mDoc._id.toString(),
        slug: mDoc.slug,
        name: mDoc.name,
        pricePaise: mDoc.pricePaise,
        availability: mDoc.availability,
        addOns: mDoc.addOns,
      });
    }

    // Tables & QR hashes
    const tablesSummary = [];
    for (const tSpec of cafeSpec.tables) {
      const qrTokenHash = Table.hashQrToken(tSpec.qrToken);
      const tDoc = await Table.findOneAndUpdate(
        { cafeId: cafeDoc._id, number: tSpec.number },
        {
          $set: {
            cafeId: cafeDoc._id,
            number: tSpec.number,
            seats: tSpec.seats,
            area: tSpec.area,
            status: 'Available',
            activeOrderId: null,
            assignedWaiterId: staffByRole.waiter?._id || null,
            qrTokenHash,
            qrConfig: {
              destinationPath: `/customer/welcome?cafe=${cafeSpec.slug}&table=${tSpec.number}`,
              printFormat: 'Table tent · A6',
              brandColor: '#173F35',
              version: 1,
              scansToday: 0,
              lastGeneratedAt: new Date(),
              revokedAt: null,
            },
          },
        },
        { new: true, upsert: true, runValidators: true }
      );
      tablesSummary.push({
        id: tDoc._id.toString(),
        number: tDoc.number,
        area: tDoc.area,
        qrToken: tSpec.qrToken,
        welcomeUrl: `/customer/welcome?cafe=${cafeSpec.slug}&table=${tDoc.number}&token=${tSpec.qrToken}`,
      });
    }

    // Ensure clean Counter floor starting at 2000 for isolated E2E orders
    await Counter.findOneAndUpdate(
      { cafeId: cafeDoc._id, name: 'orderNumber' },
      { $setOnInsert: { seq: 2000 } },
      { upsert: true }
    );

    cafesSummary.push({
      id: cafeDoc._id.toString(),
      slug: cafeDoc.slug,
      name: cafeDoc.name,
      taxRateBps: cafeDoc.taxRateBps,
      staff: staffSummary,
      items: itemsSummary,
      tables: tablesSummary,
    });
  }

  return {
    databaseName: dbName,
    platformUsers,
    cafes: cafesSummary,
    customerOrderTemplates: {
      payAtCounter: {
        paymentMethod: 'pay_at_counter',
        cafeSlug: 'e2e-cedar-roasters',
        tableNumber: '01',
      },
      razorpayTestMode: {
        paymentMethod: 'razorpay',
        cafeSlug: 'e2e-cedar-roasters',
        tableNumber: '02',
      },
    },
  };
}

/**
 * Deletes ONLY records belonging to the isolated E2E fixture cafes, platform emails, and plans.
 * Never drops the database or removes unrelated records.
 */
export async function cleanupE2EFixtures() {
  const dbName = mongoose.connection?.name || '';
  if (!dbName.toLowerCase().includes('test') || dbName.toLowerCase() === 'test') {
    throw new Error(`Refusing cleanup on non-isolated database "${dbName}".`);
  }

  const e2eCafes = await Cafe.find({ slug: { $in: E2E_FIXTURE_SPEC.cafeSlugs } }).select('_id');
  const cafeIds = e2eCafes.map((c) => c._id);

  const e2eEmails = [
    ...E2E_FIXTURE_SPEC.platformUsers.map((u) => u.email),
    ...E2E_FIXTURE_SPEC.cafes.flatMap((c) => c.staff.map((s) => s.email)),
  ];
  const e2eUsers = await User.find({
    $or: [{ email: { $in: e2eEmails } }, ...(cafeIds.length ? [{ cafeId: { $in: cafeIds } }] : [])],
  }).select('_id');
  const userIds = e2eUsers.map((u) => u._id);

  const counts = {};
  if (cafeIds.length > 0) {
    counts.orders = (await Order.deleteMany({ cafeId: { $in: cafeIds } })).deletedCount;
    counts.payments = (await Payment.deleteMany({ cafeId: { $in: cafeIds } })).deletedCount;
    counts.assistance = (await AssistanceRequest.deleteMany({ cafeId: { $in: cafeIds } })).deletedCount;
    counts.tables = (await Table.deleteMany({ cafeId: { $in: cafeIds } })).deletedCount;
    counts.menuItems = (await MenuItem.deleteMany({ cafeId: { $in: cafeIds } })).deletedCount;
    counts.categories = (await Category.deleteMany({ cafeId: { $in: cafeIds } })).deletedCount;
    counts.invoices = (await Invoice.deleteMany({ cafeId: { $in: cafeIds } })).deletedCount;
    counts.subscriptions = (await Subscription.deleteMany({ cafeId: { $in: cafeIds } })).deletedCount;
    counts.counters = (await Counter.deleteMany({ cafeId: { $in: cafeIds } })).deletedCount;
    counts.cafes = (await Cafe.deleteMany({ _id: { $in: cafeIds } })).deletedCount;
  }

  const securityFilter = {
    $or: [
      ...(cafeIds.length ? [{ cafeId: { $in: cafeIds } }] : []),
      ...(userIds.length ? [{ userId: { $in: userIds } }] : []),
    ],
  };
  if (securityFilter.$or.length > 0) {
    counts.securityEvents = (await SecurityEvent.deleteMany(securityFilter)).deletedCount;
  }

  if (userIds.length > 0) {
    counts.users = (await User.deleteMany({ _id: { $in: userIds } })).deletedCount;
  }

  counts.plans = (
    await SubscriptionPlan.deleteMany({ slug: { $in: E2E_FIXTURE_SPEC.planSlugs } })
  ).deletedCount;

  return { databaseName: dbName, deletedCounts: counts };
}
