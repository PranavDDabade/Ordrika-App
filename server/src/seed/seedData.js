import crypto from 'node:crypto';
import { getEnv, isLocalAddress } from '../config/env.js';
import { encryptQrToken } from '../utils/tokenCrypto.js';
import { connectDB, disconnectDB, prisma } from '../config/db.js';
import { hashPassword } from '../models/User.js';
import { hashQrToken } from '../models/Table.js';
import { hashTrackingToken } from '../models/Order.js';
import { DEFAULT_PLANS } from '../services/subscription/defaultPlans.js';
import { addBillingCycle } from '../services/subscription/subscriptionHelpers.js';

const DEV_DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'CafeFlowDev!2026';

async function seed() {
  const env = getEnv();
  // The demo staff have a password that anyone can read in this repository
  if (env.nodeEnv === 'production' || !isLocalAddress(env.databaseUrl)) {
    throw new Error('Demo data can only be added to a development database on this computer.');
  }
  await connectDB(env.databaseUrl);

  // 1. Subscription plans
  const plansBySlug = {};
  for (const spec of DEFAULT_PLANS) {
    const plan = await prisma.subscriptionPlan.upsert({
      where: { slug: spec.slug },
      create: spec,
      update: spec,
    });
    plansBySlug[spec.slug] = plan;
  }

  // 2. Demo Cafe: Willow & Oak
  const cafeData = {
    name: 'Willow & Oak',
    slug: 'willow-and-oak',
    publicUrl: 'willow.cafeflow.app',
    contactEmail: 'hello@willowandoak.co',
    phone: '+91 22 4890 1122',
    gstin: '27AABCU9603R1ZM',
    location: 'Brooklyn, New York',
    address: '128 Atlantic Ave, Brooklyn, NY 11201',
    timezone: 'America / New York (EST)',
    status: 'Active',
    businessHours: {
      weekday: '7:00 am – 8:00 pm',
      weekend: '8:00 am – 9:00 pm',
    },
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
    wifiName: 'WillowGuest',
    openUntilLabel: 'Open until 8 pm',
    seasonalPromo: {
      title: 'Your morning, made better.',
      subtitle: 'Coffee + any toast · save 15%',
    },
    loyalty: { enabled: true, pointsPer100Rupees: 50, minRedeemPoints: 5, maxRedeemPercent: 50 },
    notifications: { whatsappEnabled: true, smsEnabled: false },
    upi: { enabled: false, vpa: '', payeeName: '', qrAssetId: null },
  };

  let cafe = await prisma.cafe.upsert({
    where: { slug: 'willow-and-oak' },
    create: cafeData,
    update: cafeData,
  });

  // 3. Cafe Subscription
  const subscriptionStart = new Date();
  const subData = {
    cafeId: cafe.id,
    planId: plansBySlug.professional.id,
    billingCycle: 'monthly',
    source: 'admin',
    planSnapshot: {
      name: plansBySlug.professional.name,
      slug: plansBySlug.professional.slug,
      pricePaise: plansBySlug.professional.monthlyPricePaise,
    },
    cancelledAt: null,
    terminatedAt: null,
    expiredAt: null,
    status: 'Active',
    startDate: subscriptionStart,
    renewalDate: addBillingCycle(subscriptionStart, 'monthly'),
    billingDetails: {
      contactEmail: 'hello@willowandoak.co',
      cardLast4: '4242',
      brand: 'Visa',
      autoRetry: true,
    },
  };

  const subscription = await prisma.subscription.upsert({
    where: { cafeId: cafe.id },
    create: subData,
    update: subData,
  });

  if (!cafe.subscriptionId || cafe.subscriptionId !== subscription.id) {
    cafe = await prisma.cafe.update({
      where: { id: cafe.id },
      data: { subscriptionId: subscription.id },
    });
  }

  // 4. Categories
  const categorySpecs = [
    { name: 'Breakfast & brunch', slug: 'breakfast-brunch', displayOrder: 1, visibility: 'Published' },
    { name: 'Coffee & espresso', slug: 'coffee-espresso', displayOrder: 2, visibility: 'Published' },
    { name: 'Bowls & salads', slug: 'bowls-salads', displayOrder: 3, visibility: 'Published' },
    { name: 'Seasonal specials', slug: 'seasonal-specials', displayOrder: 4, visibility: 'Hidden' },
  ];

  const categoriesBySlug = {};
  for (const spec of categorySpecs) {
    const category = await prisma.category.upsert({
      where: { cafeId_slug: { cafeId: cafe.id, slug: spec.slug } },
      create: { ...spec, cafeId: cafe.id },
      update: spec,
    });
    categoriesBySlug[spec.slug] = category;
  }

  // 5. Menu items
  const menuSpecs = [
    {
      slug: 'avocado-toast',
      categorySlug: 'breakfast-brunch',
      name: 'Avocado toast',
      description: 'Poached egg · sourdough',
      fullDescription:
        'Smashed avocado, a perfectly poached egg, chili flakes and garden herbs on toasted sourdough.',
      pricePaise: 1250,
      imageUrl: '/assets/images/dishes/avocado-toast.png',
      availability: 'Available',
      isPopular: true,
      dietType: 'egg',
      badges: [
        { label: 'Vegetarian', tone: 'secondary' },
        { label: 'Gluten · Egg', tone: 'warning' },
      ],
      addOns: [{ id: 'extra-poached-egg', label: 'Extra poached egg', pricePaise: 200 }],
    },
    {
      slug: 'iced-oat-latte',
      categorySlug: 'coffee-espresso',
      name: 'Iced oat latte',
      description: 'Double espresso · oat milk',
      fullDescription:
        'House-roasted double espresso poured over cold oat milk and ice for a smooth, balanced finish.',
      pricePaise: 550,
      imageUrl: '/assets/images/dishes/iced-oat-latte.png',
      availability: 'Available',
      isPopular: true,
      dietType: 'veg',
      badges: [
        { label: 'Dairy-free', tone: 'secondary' },
        { label: 'Oat', tone: 'warning' },
      ],
      addOns: [{ id: 'extra-shot', label: 'Extra espresso shot', pricePaise: 150 }],
    },
    {
      slug: 'harvest-bowl',
      categorySlug: 'bowls-salads',
      name: 'Harvest bowl',
      description: 'Quinoa · greens · tahini',
      fullDescription:
        'Warm tri-color quinoa, roasted seasonal vegetables, crispy chickpeas, avocado, and lemon tahini dressing.',
      pricePaise: 1400,
      imageUrl: '/assets/images/dishes/harvest-bowl.png',
      availability: 'Available',
      isPopular: true,
      dietType: 'veg',
      badges: [
        { label: 'Plant-based', tone: 'secondary' },
        { label: 'Sesame', tone: 'warning' },
      ],
      addOns: [{ id: 'add-poached-egg', label: 'Add poached egg', pricePaise: 200 }],
    },
    {
      slug: 'vanilla-cold-brew',
      categorySlug: 'coffee-espresso',
      name: 'Vanilla cold brew',
      description: 'Slow-steeped cold brew · vanilla bean',
      fullDescription: '18-hour cold brew finished with house vanilla bean syrup.',
      pricePaise: 550,
      imageUrl: '/assets/images/dishes/iced-oat-latte.png',
      availability: 'Available',
      isPopular: false,
      dietType: 'veg',
      badges: [{ label: 'Dairy-free', tone: 'secondary' }],
      addOns: [],
      stockQuantity: 4,
    },
    {
      slug: 'green-goddess-bowl',
      categorySlug: 'bowls-salads',
      name: 'Green goddess bowl',
      description: 'Greens · avocado · herb dressing',
      fullDescription: 'Seasonal greens, grains, seeds, and house green goddess herb dressing.',
      pricePaise: 1400,
      imageUrl: '/assets/images/dishes/harvest-bowl.png',
      availability: 'Available',
      isPopular: false,
      dietType: 'veg',
      badges: [{ label: 'Plant-based', tone: 'secondary' }],
      addOns: [],
    },
    {
      slug: 'chili-egg-toast',
      categorySlug: 'breakfast-brunch',
      name: 'Chili egg toast',
      description: 'Soft egg · chili crisp · sourdough',
      fullDescription: 'Toasted country sourdough topped with soft eggs and house chili crisp.',
      pricePaise: 1250,
      imageUrl: '/assets/images/dishes/avocado-toast.png',
      availability: 'Sold out',
      isPopular: false,
      dietType: 'egg',
      badges: [{ label: 'Gluten · Egg', tone: 'warning' }],
      addOns: [],
    },
  ];

  const itemsBySlug = {};
  for (const spec of menuSpecs) {
    const { categorySlug, ...rest } = spec;
    const payload = {
      stockQuantity: null,
      soldOutReason: '',
      ...rest,
      cafeId: cafe.id,
      categoryId: categoriesBySlug[categorySlug].id,
    };
    const item = await prisma.menuItem.upsert({
      where: { cafeId_slug: { cafeId: cafe.id, slug: spec.slug } },
      create: payload,
      update: payload,
    });
    itemsBySlug[spec.slug] = item;
  }

  // 5b. Demo coupon
  await prisma.coupon.upsert({
    where: { cafeId_code: { cafeId: cafe.id, code: 'WELCOME10' } },
    create: {
      cafeId: cafe.id,
      code: 'WELCOME10',
      description: 'First visit treat',
      type: 'percent',
      value: 1000,
      maxDiscountPaise: 500,
      minOrderPaise: 1500,
      active: true,
      showToGuests: true,
      usedCount: 0,
    },
    update: {
      description: 'First visit treat',
      type: 'percent',
      value: 1000,
      maxDiscountPaise: 500,
      minOrderPaise: 1500,
      active: true,
      showToGuests: true,
    },
  });

  // 6. Demo Users
  const devPasswordHash = await hashPassword(DEV_DEMO_PASSWORD);
  const userSpecs = [
    {
      name: 'Demo Owner',
      email: 'owner@willow-demo.local',
      role: 'owner',
      cafeId: cafe.id,
      status: 'Active',
      shiftDetails: { floor: 'All', shiftHours: 'Full access' },
    },
    {
      name: 'Demo Manager',
      email: 'manager@willow-demo.local',
      role: 'manager',
      cafeId: cafe.id,
      status: 'Active',
      shiftDetails: { floor: 'Main floor', shiftHours: '7:00 am – 3:00 pm' },
    },
    {
      name: 'Demo Kitchen',
      email: 'kitchen@willow-demo.local',
      role: 'kitchen',
      cafeId: cafe.id,
      status: 'On shift',
      shiftDetails: { floor: 'Kitchen', shiftHours: '7:00 am – 3:00 pm' },
    },
    {
      name: 'Demo Waiter',
      email: 'waiter@willow-demo.local',
      role: 'waiter',
      cafeId: cafe.id,
      status: 'On shift',
      shiftDetails: { floor: 'Main floor', shiftHours: '8:00 am – 4:00 pm' },
    },
    {
      name: 'Demo Platform Admin',
      email: 'platform@cafeflow-demo.local',
      role: 'super_admin',
      cafeId: null,
      status: 'Active',
      shiftDetails: { floor: '', shiftHours: '' },
    },
  ];

  const usersByRole = {};
  for (const spec of userSpecs) {
    let user;
    if (spec.cafeId === null) {
      const existing = await prisma.user.findFirst({ where: { email: spec.email, cafeId: null } });
      user = existing
        ? await prisma.user.update({
            where: { id: existing.id },
            data: { name: spec.name, role: spec.role, status: spec.status, shiftDetails: spec.shiftDetails },
          })
        : await prisma.user.create({
            data: { ...spec, passwordHash: devPasswordHash },
          });
    } else {
      user = await prisma.user.upsert({
        where: { email_cafeId: { email: spec.email, cafeId: spec.cafeId } },
        create: { ...spec, passwordHash: devPasswordHash },
        update: { name: spec.name, role: spec.role, status: spec.status, shiftDetails: spec.shiftDetails },
      });
    }
    usersByRole[spec.role] = user;
  }

  // 7. 18 Tables
  const availableTableNumbers = new Set(['03', '06', '09', '12', '15', '17']);
  const tablesByNumber = {};
  for (let i = 1; i <= 18; i += 1) {
    const num = String(i).padStart(2, '0');
    const area = i <= 12 ? 'Main floor' : 'Patio';
    const seats = i % 2 === 0 ? 4 : 2;
    const status = availableTableNumbers.has(num) ? 'Available' : 'Occupied';
    const rawSeedQrToken = `dev-qr-${cafe.slug}-table-${num}`;
    const qrTokenHash = hashQrToken(rawSeedQrToken);
    const qrConfig = {
      destinationPath: `/customer/welcome?cafe=${cafe.slug}&table=${num}`,
      printFormat: 'Table tent · A6',
      brandColor: '#173F35',
      version: 1,
      scansToday: num === '08' ? 24 : num === '09' ? 18 : 0,
      lastGeneratedAt: '2026-12-10T10:00:00.000Z',
      revokedAt: null,
    };

    const tableId = crypto.randomUUID();
    let table = await prisma.table.upsert({
      where: { cafeId_number: { cafeId: cafe.id, number: num } },
      create: {
        id: tableId,
        cafeId: cafe.id,
        number: num,
        seats,
        area,
        status,
        assignedWaiterId: usersByRole.waiter.id,
        qrTokenHash,
        qrTokenEncrypted: encryptQrToken(rawSeedQrToken, { cafeId: cafe.id, tableId }),
        qrConfig,
      },
      update: {
        seats,
        area,
        status,
        assignedWaiterId: usersByRole.waiter.id,
        qrConfig,
      },
    });

    if (table.qrTokenHash === qrTokenHash && !table.qrTokenEncrypted) {
      table = await prisma.table.update({
        where: { id: table.id },
        data: {
          qrTokenEncrypted: encryptQrToken(rawSeedQrToken, {
            cafeId: cafe.id,
            tableId: table.id,
          }),
        },
      });
    }
    tablesByNumber[num] = table;
  }

  // 8. Demo Orders
  const orderSpecs = [
    {
      orderNumber: 1046,
      tableNumber: '05',
      status: 'new',
      noteTag: 'ALLERGY',
      noteText: 'Sesame — no tahini',
      items: [
        { slug: 'harvest-bowl', qty: 2 },
        { slug: 'iced-oat-latte', qty: 1 },
      ],
    },
    {
      orderNumber: 1045,
      tableNumber: '11',
      status: 'new',
      noteTag: 'NOTE',
      noteText: 'Extra hot coffee',
      items: [
        { slug: 'chili-egg-toast', qty: 1 },
        { slug: 'iced-oat-latte', qty: 1 },
      ],
    },
    {
      orderNumber: 1044,
      tableNumber: '02',
      status: 'accepted',
      noteTag: 'NOTE',
      noteText: 'Eggs well done',
      items: [
        { slug: 'avocado-toast', qty: 2 },
        { slug: 'vanilla-cold-brew', qty: 2 },
      ],
    },
    {
      orderNumber: 1043,
      tableNumber: '06',
      status: 'accepted',
      noteTag: 'NOTE',
      noteText: 'Dressing on the side',
      items: [
        { slug: 'harvest-bowl', qty: 1 },
        { slug: 'vanilla-cold-brew', qty: 1 },
      ],
    },
    {
      orderNumber: 1042,
      tableNumber: '08',
      status: 'preparing',
      noteTag: 'NOTE',
      noteText: 'No chili on toast',
      items: [
        { slug: 'avocado-toast', qty: 1 },
        { slug: 'iced-oat-latte', qty: 1 },
      ],
    },
    {
      orderNumber: 1040,
      tableNumber: '03',
      status: 'preparing',
      noteTag: 'NOTE',
      noteText: 'Oat milk only',
      items: [
        { slug: 'green-goddess-bowl', qty: 2 },
        { slug: 'iced-oat-latte', qty: 1 },
      ],
    },
    {
      orderNumber: 1041,
      tableNumber: '12',
      status: 'ready',
      noteTag: 'WAITER',
      noteText: 'Demo Waiter notified',
      waiterNotifiedAt: new Date(),
      items: [
        { slug: 'avocado-toast', qty: 2 },
        { slug: 'iced-oat-latte', qty: 2 },
      ],
    },
    {
      orderNumber: 1039,
      tableNumber: '04',
      status: 'ready',
      noteTag: 'WAITER',
      noteText: 'Demo Waiter notified',
      waiterNotifiedAt: new Date(),
      items: [
        { slug: 'harvest-bowl', qty: 1 },
        { slug: 'vanilla-cold-brew', qty: 1 },
      ],
    },
  ];

  const ordersByNumber = {};
  for (const spec of orderSpecs) {
    const itemSnapshots = spec.items.map(({ slug, qty }) => {
      const menuItem = itemsBySlug[slug];
      return {
        menuItemId: menuItem.id,
        nameSnapshot: menuItem.name,
        unitPricePaise: menuItem.pricePaise,
        quantity: qty,
        selectedAddOns: [],
        specialInstructions: '',
        lineTotalPaise: menuItem.pricePaise * qty,
      };
    });

    const subtotalPaise = itemSnapshots.reduce((sum, i) => sum + i.lineTotalPaise, 0);
    const taxPaise = Math.round(subtotalPaise * 0.08);
    const totalPaise = subtotalPaise + taxPaise;
    const idempotencyKey = `seed-${cafe.slug}-${spec.orderNumber}`;
    const trackingTokenHash = hashTrackingToken(`dev-track-${cafe.slug}-${spec.orderNumber}`);

    const now = new Date();
    const timestamps = {
      receivedAt: now.toISOString(),
      acceptedAt: spec.status !== 'new' ? now.toISOString() : null,
      preparingAt: spec.status === 'preparing' || spec.status === 'ready' ? now.toISOString() : null,
      readyAt: spec.status === 'ready' ? now.toISOString() : null,
    };

    const sharedFields = {
      tableId: tablesByNumber[spec.tableNumber].id,
      tableNumber: spec.tableNumber,
      customerDetails: { name: 'Demo Guest', email: 'guest@willow-demo.local', phone: '' },
      items: itemSnapshots,
      subtotalPaise,
      taxPaise,
      totalPaise,
      paymentMethod: 'pay_at_counter',
      paymentStatus: 'Pending',
      status: spec.status,
      noteTag: spec.noteTag,
      noteText: spec.noteText,
      waiterId: usersByRole.waiter.id,
      waiterNotifiedAt: spec.waiterNotifiedAt || null,
      receivedAt: now,
      readyAt: spec.status === 'ready' ? now : null,
      timestampsByStatus: timestamps,
    };

    const order = await prisma.order.upsert({
      where: { cafeId_orderNumber: { cafeId: cafe.id, orderNumber: spec.orderNumber } },
      create: {
        cafeId: cafe.id,
        orderNumber: spec.orderNumber,
        idempotencyKey,
        trackingTokenHash,
        ...sharedFields,
      },
      update: sharedFields,
    });
    ordersByNumber[spec.orderNumber] = order;
  }

  await prisma.table.update({
    where: { id: tablesByNumber['08'].id },
    data: { activeOrderId: ordersByNumber[1042].id },
  });

  // 9. Counter (>= 1046)
  await prisma.$executeRaw`
    INSERT INTO counters (id, cafe_id, name, seq, created_at, updated_at)
    VALUES (${crypto.randomUUID()}::uuid, ${cafe.id}::uuid, 'orderNumber', 1046, NOW(), NOW())
    ON CONFLICT (cafe_id, name)
    DO UPDATE SET seq = GREATEST(counters.seq, 1046), updated_at = NOW()
  `;

  // 10. Assistance request on Table 08
  const existingAssist = await prisma.assistanceRequest.findFirst({
    where: { cafeId: cafe.id, tableNumber: '08', status: 'pending' },
    select: { id: true },
  });
  if (!existingAssist) {
    await prisma.assistanceRequest.create({
      data: {
        cafeId: cafe.id,
        tableId: tablesByNumber['08'].id,
        tableNumber: '08',
        status: 'pending',
      },
    });
  }

  // 11. Sample Invoices
  const invoiceSpecs = [
    {
      invoiceNumber: 'INV-2026-1248',
      planNameSnapshot: 'Professional',
      amountPaise: 99900,
      status: 'Paid',
      issuedAt: new Date('2026-12-18T00:00:00.000Z'),
    },
    {
      invoiceNumber: 'INV-2026-1247',
      planNameSnapshot: 'Enterprise',
      amountPaise: 199900,
      status: 'Paid',
      issuedAt: new Date('2026-12-18T00:00:00.000Z'),
    },
    {
      invoiceNumber: 'INV-2026-1246',
      planNameSnapshot: 'Professional',
      amountPaise: 99900,
      status: 'Failed',
      issuedAt: new Date('2026-12-17T00:00:00.000Z'),
    },
  ];
  for (const inv of invoiceSpecs) {
    await prisma.invoice.upsert({
      where: { invoiceNumber: inv.invoiceNumber },
      create: { ...inv, cafeId: cafe.id, subscriptionId: subscription.id },
      update: { ...inv, cafeId: cafe.id, subscriptionId: subscription.id },
    });
  }

  // 12. Security Events
  const existingEventCount = await prisma.securityEvent.count();
  if (existingEventCount === 0) {
    await prisma.securityEvent.createMany({
      data: [
        {
          event: 'Role updated · Manager',
          userId: usersByRole.manager.id,
          userName: usersByRole.manager.name,
          cafeId: cafe.id,
          workspaceName: cafe.name,
          occurredAt: new Date('2026-12-18T12:32:00.000Z'),
        },
        {
          event: 'Two-factor authentication enabled',
          userId: usersByRole.super_admin.id,
          userName: usersByRole.super_admin.name,
          cafeId: null,
          workspaceName: 'CafeFlow',
          occurredAt: new Date('2026-12-18T11:48:00.000Z'),
        },
      ],
    });
  }

  console.log('[seed] Idempotent seed completed for Willow & Oak:', {
    cafeId: cafe.id,
    plans: Object.keys(plansBySlug).length,
    categories: Object.keys(categoriesBySlug).length,
    menuItems: Object.keys(itemsBySlug).length,
    tables: Object.keys(tablesByNumber).length,
    users: Object.keys(usersByRole).length,
    orders: Object.keys(ordersByNumber).length,
  });

  await disconnectDB();
}

seed().catch(async (err) => {
  console.error('[seed] Failed:', err.message);
  await disconnectDB().catch(() => {});
  process.exit(1);
});
