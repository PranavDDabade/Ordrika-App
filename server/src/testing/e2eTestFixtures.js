import crypto from 'node:crypto';
import { prisma } from '../config/db.js';
import { hashPassword } from '../models/User.js';
import { hashQrToken } from '../models/Table.js';
import { encryptQrToken } from '../utils/tokenCrypto.js';
import { extractPostgresDbName } from './testEnvGuard.js';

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

function assertIsolatedDbName() {
  const dbName = extractPostgresDbName(process.env.DATABASE_URL) || String(process.env.TEST_DB_NAME || '');
  if (!dbName.toLowerCase().includes('test') || dbName.toLowerCase() === 'test') {
    throw new Error(`Refusing to operate on non-isolated DB "${dbName}".`);
  }
  return dbName;
}

export async function seedE2EFixtures({ password } = {}) {
  const fixturePassword = String(password || process.env.E2E_FIXTURE_PASSWORD || '').trim();
  if (!fixturePassword || fixturePassword.length < 8) {
    throw new Error('E2E_FIXTURE_PASSWORD (min 8 chars) is required to seed isolated E2E fixtures.');
  }

  const dbName = assertIsolatedDbName();
  const passwordHash = await hashPassword(fixturePassword);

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
    plansBySlug[spec.slug] = await prisma.subscriptionPlan.upsert({
      where: { slug: spec.slug },
      create: spec,
      update: spec,
    });
  }

  const platformUsers = [];
  for (const spec of E2E_FIXTURE_SPEC.platformUsers) {
    const existing = await prisma.user.findFirst({ where: { email: spec.email, cafeId: null } });
    const userDoc = existing
      ? await prisma.user.update({
          where: { id: existing.id },
          data: {
            name: spec.name,
            role: spec.role,
            status: 'Active',
            passwordHash,
            activeSessions: [],
          },
        })
      : await prisma.user.create({
          data: {
            email: spec.email,
            name: spec.name,
            role: spec.role,
            cafeId: null,
            status: 'Active',
            passwordHash,
            activeSessions: [],
          },
        });
    platformUsers.push({ id: userDoc.id, email: userDoc.email, role: userDoc.role });
  }

  const cafesSummary = [];
  for (const cafeSpec of E2E_FIXTURE_SPEC.cafes) {
    const cafeData = {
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
        acceptOrdersOutsideHours: true,
        tableService: true,
        guestCheckout: true,
        requireCustomerDetails: false,
        payBeforeCooking: false,
        paymentMethods: 'both',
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
    };

    let cafeDoc = await prisma.cafe.upsert({
      where: { slug: cafeSpec.slug },
      create: cafeData,
      update: cafeData,
    });

    const plan = plansBySlug[cafeSpec.planSlug];
    const startDate = new Date();
    const renewalDate = new Date(startDate.getTime() + 30 * 24 * 60 * 60 * 1000);

    const subDoc = await prisma.subscription.upsert({
      where: { cafeId: cafeDoc.id },
      create: {
        cafeId: cafeDoc.id,
        planId: plan.id,
        status: 'Active',
        startDate,
        renewalDate,
        billingDetails: { contactEmail: cafeSpec.contactEmail, cardLast4: '', brand: '', autoRetry: true },
      },
      update: {
        planId: plan.id,
        status: 'Active',
        startDate,
        renewalDate,
        billingDetails: { contactEmail: cafeSpec.contactEmail, cardLast4: '', brand: '', autoRetry: true },
      },
    });

    cafeDoc = await prisma.cafe.update({
      where: { id: cafeDoc.id },
      data: { subscriptionId: subDoc.id },
    });

    const invoiceNum = `INV-E2E-${cafeSpec.slug.toUpperCase().replace(/[^A-Z0-9]/g, '')}`;
    await prisma.invoice.upsert({
      where: { invoiceNumber: invoiceNum },
      create: {
        invoiceNumber: invoiceNum,
        cafeId: cafeDoc.id,
        subscriptionId: subDoc.id,
        planNameSnapshot: plan.name,
        amountPaise: plan.monthlyPricePaise,
        status: 'Paid',
        issuedAt: startDate,
      },
      update: {
        cafeId: cafeDoc.id,
        subscriptionId: subDoc.id,
        planNameSnapshot: plan.name,
        amountPaise: plan.monthlyPricePaise,
        status: 'Paid',
        issuedAt: startDate,
      },
    });

    const staffByRole = {};
    const staffSummary = [];
    for (const sSpec of cafeSpec.staff) {
      const sDoc = await prisma.user.upsert({
        where: { email_cafeId: { email: sSpec.email, cafeId: cafeDoc.id } },
        create: {
          email: sSpec.email,
          cafeId: cafeDoc.id,
          name: sSpec.name,
          role: sSpec.role,
          status: sSpec.status,
          passwordHash,
          activeSessions: [],
        },
        update: {
          name: sSpec.name,
          role: sSpec.role,
          status: sSpec.status,
          passwordHash,
          activeSessions: [],
        },
      });
      staffByRole[sSpec.role] = sDoc;
      staffSummary.push({ id: sDoc.id, email: sDoc.email, role: sDoc.role });
    }

    const categoriesBySlug = {};
    for (const cSpec of cafeSpec.categories) {
      categoriesBySlug[cSpec.slug] = await prisma.category.upsert({
        where: { cafeId_slug: { cafeId: cafeDoc.id, slug: cSpec.slug } },
        create: { ...cSpec, cafeId: cafeDoc.id },
        update: cSpec,
      });
    }

    const itemsSummary = [];
    for (const mSpec of cafeSpec.menuItems) {
      const { categorySlug, ...rest } = mSpec;
      const mDoc = await prisma.menuItem.upsert({
        where: { cafeId_slug: { cafeId: cafeDoc.id, slug: mSpec.slug } },
        create: {
          ...rest,
          cafeId: cafeDoc.id,
          categoryId: categoriesBySlug[categorySlug].id,
        },
        update: {
          ...rest,
          categoryId: categoriesBySlug[categorySlug].id,
        },
      });
      itemsSummary.push({
        id: mDoc.id,
        slug: mDoc.slug,
        name: mDoc.name,
        pricePaise: mDoc.pricePaise,
        availability: mDoc.availability,
        addOns: mDoc.addOns,
      });
    }

    const tablesSummary = [];
    for (const tSpec of cafeSpec.tables) {
      const qrTokenHash = hashQrToken(tSpec.qrToken);
      const tableId = crypto.randomUUID();
      const tDoc = await prisma.table.upsert({
        where: { cafeId_number: { cafeId: cafeDoc.id, number: tSpec.number } },
        create: {
          id: tableId,
          cafeId: cafeDoc.id,
          number: tSpec.number,
          seats: tSpec.seats,
          area: tSpec.area,
          status: 'Available',
          activeOrderId: null,
          assignedWaiterId: staffByRole.waiter?.id || null,
          qrTokenHash,
          qrTokenEncrypted: encryptQrToken(tSpec.qrToken, { cafeId: cafeDoc.id, tableId }),
          qrConfig: {
            destinationPath: `/customer/welcome?cafe=${cafeSpec.slug}&table=${tSpec.number}`,
            printFormat: 'Table tent · A6',
            brandColor: '#173F35',
            version: 1,
            scansToday: 0,
            lastGeneratedAt: new Date().toISOString(),
            revokedAt: null,
          },
        },
        update: {
          seats: tSpec.seats,
          area: tSpec.area,
          status: 'Available',
          activeOrderId: null,
          assignedWaiterId: staffByRole.waiter?.id || null,
          qrTokenHash,
        },
      });
      tablesSummary.push({
        id: tDoc.id,
        number: tDoc.number,
        area: tDoc.area,
        qrToken: tSpec.qrToken,
        welcomeUrl: `/customer/welcome?cafe=${cafeSpec.slug}&table=${tDoc.number}&token=${tSpec.qrToken}`,
      });
    }

    await prisma.counter.upsert({
      where: { cafeId_name: { cafeId: cafeDoc.id, name: 'orderNumber' } },
      create: { cafeId: cafeDoc.id, name: 'orderNumber', seq: 2000 },
      update: {},
    });

    cafesSummary.push({
      id: cafeDoc.id,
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

export async function cleanupE2EFixtures() {
  const dbName = assertIsolatedDbName();

  const e2eCafes = await prisma.cafe.findMany({
    where: { slug: { in: E2E_FIXTURE_SPEC.cafeSlugs } },
    select: { id: true },
  });
  const cafeIds = e2eCafes.map((c) => c.id);

  const e2eEmails = [
    ...E2E_FIXTURE_SPEC.platformUsers.map((u) => u.email),
    ...E2E_FIXTURE_SPEC.cafes.flatMap((c) => c.staff.map((s) => s.email)),
  ];
  const e2eUsers = await prisma.user.findMany({
    where: {
      OR: [
        { email: { in: e2eEmails } },
        ...(cafeIds.length ? [{ cafeId: { in: cafeIds } }] : []),
      ],
    },
    select: { id: true },
  });
  const userIds = e2eUsers.map((u) => u.id);

  const counts = {};
  if (cafeIds.length > 0) {
    counts.orders = (await prisma.order.deleteMany({ where: { cafeId: { in: cafeIds } } })).count;
    counts.payments = (await prisma.payment.deleteMany({ where: { cafeId: { in: cafeIds } } })).count;
    counts.assistance = (
      await prisma.assistanceRequest.deleteMany({ where: { cafeId: { in: cafeIds } } })
    ).count;
    counts.tables = (await prisma.table.deleteMany({ where: { cafeId: { in: cafeIds } } })).count;
    counts.menuItems = (await prisma.menuItem.deleteMany({ where: { cafeId: { in: cafeIds } } })).count;
    counts.categories = (await prisma.category.deleteMany({ where: { cafeId: { in: cafeIds } } })).count;
    counts.invoices = (await prisma.invoice.deleteMany({ where: { cafeId: { in: cafeIds } } })).count;
    counts.subscriptions = (
      await prisma.subscription.deleteMany({ where: { cafeId: { in: cafeIds } } })
    ).count;
    counts.counters = (await prisma.counter.deleteMany({ where: { cafeId: { in: cafeIds } } })).count;
    counts.cafes = (await prisma.cafe.deleteMany({ where: { id: { in: cafeIds } } })).count;
  }

  if (cafeIds.length || userIds.length) {
    counts.securityEvents = (
      await prisma.securityEvent.deleteMany({
        where: {
          OR: [
            ...(cafeIds.length ? [{ cafeId: { in: cafeIds } }] : []),
            ...(userIds.length ? [{ userId: { in: userIds } }] : []),
          ],
        },
      })
    ).count;
  }

  if (userIds.length > 0) {
    counts.users = (await prisma.user.deleteMany({ where: { id: { in: userIds } } })).count;
  }

  counts.plans = (
    await prisma.subscriptionPlan.deleteMany({
      where: { slug: { in: E2E_FIXTURE_SPEC.planSlugs } },
    })
  ).count;

  return { databaseName: dbName, deletedCounts: counts };
}
