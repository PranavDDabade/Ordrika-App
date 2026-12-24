import crypto from 'node:crypto';
import { getEnv } from '../config/env.js';
import { encryptQrToken } from '../utils/tokenCrypto.js';
import { connectDB, disconnectDB } from '../config/db.js';
import { Cafe } from '../models/Cafe.js';
import { User } from '../models/User.js';
import { Category } from '../models/Category.js';
import { MenuItem } from '../models/MenuItem.js';
import { Table } from '../models/Table.js';
import { Order } from '../models/Order.js';
import { AssistanceRequest } from '../models/AssistanceRequest.js';
import { SubscriptionPlan } from '../models/SubscriptionPlan.js';
import { Subscription } from '../models/Subscription.js';
import { Invoice } from '../models/Invoice.js';
import { SecurityEvent } from '../models/SecurityEvent.js';
import { Counter } from '../models/Counter.js';
import { Coupon } from '../models/Coupon.js';

// Development-only demo password (overridable via SEED_DEMO_PASSWORD)
const DEV_DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'CafeFlowDev!2026';

async function seed() {
  const env = getEnv();
  await connectDB(env.mongodbUri);

  // 1. Subscription plans (integer minor units in *Paise fields matching frontend prices)
  const planSpecs = [
    {
      name: 'Starter',
      slug: 'starter',
      monthlyPricePaise: 4900,
      tagline: 'For a new neighborhood favorite.',
      features: ['QR ordering', 'Up to 10 tables', 'Essential analytics'],
      isFeatured: false,
    },
    {
      name: 'Pro',
      slug: 'pro',
      monthlyPricePaise: 9900,
      tagline: 'For a cafe finding its flow.',
      features: ['Unlimited tables', 'Kitchen & waiter apps', 'Advanced reports'],
      isFeatured: true,
    },
    {
      name: 'Growth',
      slug: 'growth',
      monthlyPricePaise: 14900,
      tagline: 'For teams ready for what’s next.',
      features: ['Everything in Pro', 'Multi-location management', 'Priority support'],
      isFeatured: false,
    },
  ];

  const plansBySlug = {};
  for (const spec of planSpecs) {
    const plan = await SubscriptionPlan.findOneAndUpdate(
      { slug: spec.slug },
      { $set: spec },
      { new: true, upsert: true, runValidators: true }
    );
    plansBySlug[spec.slug] = plan;
  }

  // 2. Demo Cafe: Willow & Oak
  const cafe = await Cafe.findOneAndUpdate(
    { slug: 'willow-and-oak' },
    {
      $set: {
        name: 'Willow & Oak',
        slug: 'willow-and-oak',
        publicUrl: 'willow.cafeflow.app',
        contactEmail: 'hello@willowandoak.co',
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
          // The demo cafe must accept test orders at any time of day.
          acceptOrdersOutsideHours: true,
          tableService: true,
          guestCheckout: true,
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
        // Demo extras: loyalty on, WhatsApp updates on (logged to the console until Twilio is set up)
        loyalty: { enabled: true, pointsPer100Rupees: 50, minRedeemPoints: 5, maxRedeemPercent: 50 },
        notifications: { whatsappEnabled: true, smsEnabled: false },
      },
    },
    { new: true, upsert: true, runValidators: true }
  );

  // 3. Cafe Subscription
  const subscription = await Subscription.findOneAndUpdate(
    { cafeId: cafe._id },
    {
      $set: {
        cafeId: cafe._id,
        planId: plansBySlug.pro._id,
        status: 'Active',
        startDate: new Date('2026-12-01T00:00:00.000Z'),
        renewalDate: new Date('2027-01-01T00:00:00.000Z'),
        billingDetails: {
          contactEmail: 'hello@willowandoak.co',
          cardLast4: '4242',
          brand: 'Visa',
          autoRetry: true,
        },
      },
    },
    { new: true, upsert: true, runValidators: true }
  );

  if (!cafe.subscriptionId || String(cafe.subscriptionId) !== String(subscription._id)) {
    cafe.subscriptionId = subscription._id;
    await cafe.save();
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
    const category = await Category.findOneAndUpdate(
      { cafeId: cafe._id, slug: spec.slug },
      { $set: { ...spec, cafeId: cafe._id } },
      { new: true, upsert: true, runValidators: true }
    );
    categoriesBySlug[spec.slug] = category;
  }

  // 5. Menu items (matching frontend menuData.js & adminDashboardData.js)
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
      // Demo: a counted item so guests see "Only 4 left" and the kitchen Stock tab has data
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
    const item = await MenuItem.findOneAndUpdate(
      { cafeId: cafe._id, slug: spec.slug },
      {
        $set: {
          stockQuantity: null,
          soldOutReason: '',
          ...rest,
          cafeId: cafe._id,
          categoryId: categoriesBySlug[categorySlug]._id,
        },
      },
      { new: true, upsert: true, runValidators: true }
    );
    itemsBySlug[spec.slug] = item;
  }

  // 5b. Demo coupon shown to guests on the menu
  await Coupon.findOneAndUpdate(
    { cafeId: cafe._id, code: 'WELCOME10' },
    {
      $set: {
        cafeId: cafe._id,
        code: 'WELCOME10',
        description: 'First visit treat',
        type: 'percent',
        value: 1000,
        maxDiscountPaise: 500,
        minOrderPaise: 1500,
        active: true,
        showToGuests: true,
      },
      $setOnInsert: { usedCount: 0 },
    },
    { upsert: true, runValidators: true }
  );

  // 6. Demo Users (development-only synthetic credentials)
  const devPasswordHash = await User.hashPassword(DEV_DEMO_PASSWORD);
  const userSpecs = [
    {
      name: 'Demo Owner',
      email: 'owner@willow-demo.local',
      role: 'owner',
      cafeId: cafe._id,
      status: 'Active',
      shiftDetails: { floor: 'All', shiftHours: 'Full access' },
    },
    {
      name: 'Demo Manager',
      email: 'manager@willow-demo.local',
      role: 'manager',
      cafeId: cafe._id,
      status: 'Active',
      shiftDetails: { floor: 'Main floor', shiftHours: '7:00 am – 3:00 pm' },
    },
    {
      name: 'Demo Kitchen',
      email: 'kitchen@willow-demo.local',
      role: 'kitchen',
      cafeId: cafe._id,
      status: 'On shift',
      shiftDetails: { floor: 'Kitchen', shiftHours: '7:00 am – 3:00 pm' },
    },
    {
      name: 'Demo Waiter',
      email: 'waiter@willow-demo.local',
      role: 'waiter',
      cafeId: cafe._id,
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
    const user = await User.findOneAndUpdate(
      { email: spec.email, cafeId: spec.cafeId },
      {
        $set: {
          name: spec.name,
          role: spec.role,
          status: spec.status,
          shiftDetails: spec.shiftDetails,
        },
        $setOnInsert: {
          passwordHash: devPasswordHash,
        },
      },
      { new: true, upsert: true, runValidators: true }
    );
    usersByRole[spec.role] = user;
  }

  // 7. 18 Tables (12 Main floor, 6 Patio)
  const availableTableNumbers = new Set(['03', '06', '09', '12', '15', '17']);
  const tablesByNumber = {};
  for (let i = 1; i <= 18; i += 1) {
    const num = String(i).padStart(2, '0');
    const area = i <= 12 ? 'Main floor' : 'Patio';
    const seats = i % 2 === 0 ? 4 : 2;
    const status = availableTableNumbers.has(num) ? 'Available' : 'Occupied';
    const rawSeedQrToken =
      env.nodeEnv === 'production'
        ? crypto.randomBytes(24).toString('hex')
        : `dev-qr-${cafe.slug}-table-${num}`;
    const qrTokenHash = Table.hashQrToken(rawSeedQrToken);

    const table = await Table.findOneAndUpdate(
      { cafeId: cafe._id, number: num },
      {
        $set: {
          cafeId: cafe._id,
          number: num,
          seats,
          area,
          status,
          assignedWaiterId: usersByRole.waiter._id,
          qrConfig: {
            destinationPath: `/customer/welcome?cafe=${cafe.slug}&table=${num}`,
            printFormat: 'Table tent · A6',
            brandColor: '#173F35',
            version: 1,
            scansToday: num === '08' ? 24 : num === '09' ? 18 : 0,
            lastGeneratedAt: new Date('2026-12-10T10:00:00.000Z'),
            revokedAt: null,
          },
        },
        $setOnInsert: {
          qrTokenHash,
        },
      },
      { new: true, upsert: true, runValidators: true }
    );
    // Keep a re-showable copy of the seed token, only while it is still the table's
    // current token (never overwrites a QR an admin regenerated later).
    await Table.updateOne(
      { _id: table._id, qrTokenHash, qrTokenEncrypted: null },
      {
        $set: {
          qrTokenEncrypted: encryptQrToken(rawSeedQrToken, {
            cafeId: cafe._id,
            tableId: table._id,
          }),
        },
      }
    );
    tablesByNumber[num] = table;
  }

  // 8. Demo Orders (#1039 - #1046 matching kitchenOrdersData.js)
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
        menuItemId: menuItem._id,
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
    const trackingTokenHash = Order.hashTrackingToken(`dev-track-${cafe.slug}-${spec.orderNumber}`);

    const now = new Date();
    const order = await Order.findOneAndUpdate(
      { cafeId: cafe._id, orderNumber: spec.orderNumber },
      {
        $set: {
          cafeId: cafe._id,
          orderNumber: spec.orderNumber,
          tableId: tablesByNumber[spec.tableNumber]._id,
          tableNumber: spec.tableNumber,
          customerDetails: { name: 'Demo Guest', email: 'guest@willow-demo.local' },
          items: itemSnapshots,
          subtotalPaise,
          taxPaise,
          totalPaise,
          paymentMethod: 'pay_at_counter',
          paymentStatus: 'Pending',
          status: spec.status,
          noteTag: spec.noteTag,
          noteText: spec.noteText,
          waiterId: usersByRole.waiter._id,
          waiterNotifiedAt: spec.waiterNotifiedAt || null,
          timestampsByStatus: {
            receivedAt: now,
            acceptedAt: spec.status !== 'new' ? now : null,
            preparingAt: spec.status === 'preparing' || spec.status === 'ready' ? now : null,
            readyAt: spec.status === 'ready' ? now : null,
          },
        },
        $setOnInsert: {
          idempotencyKey,
          trackingTokenHash,
        },
      },
      { new: true, upsert: true, runValidators: true }
    );
    ordersByNumber[spec.orderNumber] = order;
  }

  // Link Table 08 activeOrderId -> #1042
  await Table.updateOne(
    { _id: tablesByNumber['08']._id },
    { $set: { activeOrderId: ordersByNumber[1042]._id } }
  );

  // 9. Counter (keep atomic sequence >= 1046)
  await Counter.findOneAndUpdate(
    { cafeId: cafe._id, name: 'orderNumber' },
    { $max: { seq: 1046 } },
    { new: true, upsert: true }
  );

  // 10. Assistance request on Table 08 (only insert if none pending)
  const existingAssist = await AssistanceRequest.findOne({
    cafeId: cafe._id,
    tableNumber: '08',
    status: 'pending',
  });
  if (!existingAssist) {
    await AssistanceRequest.create({
      cafeId: cafe._id,
      tableId: tablesByNumber['08']._id,
      tableNumber: '08',
      status: 'pending',
    });
  }

  // 11. Sample Invoices
  const invoiceSpecs = [
    {
      invoiceNumber: 'INV-2026-1248',
      planNameSnapshot: 'Pro',
      amountPaise: 9900,
      status: 'Paid',
      issuedAt: new Date('2026-12-18T00:00:00.000Z'),
    },
    {
      invoiceNumber: 'INV-2026-1247',
      planNameSnapshot: 'Growth',
      amountPaise: 14900,
      status: 'Paid',
      issuedAt: new Date('2026-12-18T00:00:00.000Z'),
    },
    {
      invoiceNumber: 'INV-2026-1246',
      planNameSnapshot: 'Pro',
      amountPaise: 9900,
      status: 'Failed',
      issuedAt: new Date('2026-12-17T00:00:00.000Z'),
    },
  ];
  for (const inv of invoiceSpecs) {
    await Invoice.findOneAndUpdate(
      { invoiceNumber: inv.invoiceNumber },
      {
        $set: {
          ...inv,
          cafeId: cafe._id,
          subscriptionId: subscription._id,
        },
      },
      { upsert: true, runValidators: true }
    );
  }

  // 12. Security Events (idempotent check)
  const existingEventCount = await SecurityEvent.countDocuments();
  if (existingEventCount === 0) {
    await SecurityEvent.insertMany([
      {
        event: 'Role updated · Manager',
        userId: usersByRole.manager._id,
        userName: usersByRole.manager.name,
        cafeId: cafe._id,
        workspaceName: cafe.name,
        occurredAt: new Date('2026-12-18T12:32:00.000Z'),
      },
      {
        event: 'Two-factor authentication enabled',
        userId: usersByRole.super_admin._id,
        userName: usersByRole.super_admin.name,
        cafeId: null,
        workspaceName: 'CafeFlow',
        occurredAt: new Date('2026-12-18T11:48:00.000Z'),
      },
    ]);
  }

  console.log('[seed] Idempotent seed completed for Willow & Oak:', {
    cafeId: cafe._id.toString(),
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
