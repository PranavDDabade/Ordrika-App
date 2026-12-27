import crypto from 'node:crypto';
import { prisma, withTransaction } from '../../config/db.js';
import { isUniqueViolation } from '../../utils/prismaErrors.js';
import { MENU_DIET_TYPES } from '../../models/MenuItem.js';
import { buildRegeneratedQrFields, buildRevokedQrFields, hashQrToken } from '../../models/Table.js';
import { isLoginAllowed } from '../../models/User.js';
import {
  ACTIVE_ORDER_STATUSES,
  createAdminError,
  parsePagination,
  recordAdminAudit,
  slugify,
  toObjectId,
} from './adminHelpers.js';
import {
  emitCategoriesUpdated,
  emitMenuUpdated,
  emitTableStatusUpdated,
} from '../../socket/socketEvents.js';
import { decryptQrToken, encryptQrToken } from '../../utils/tokenCrypto.js';
import { getCafeBasics } from '../../utils/cafeBasics.js';
import {
  closeOpenSessionForTable,
  findOpenSession,
  findOpenSessionsByTable,
  findUnpaidSessionOrders,
} from '../tableSessionService.js';

const ITEM_AVAILABILITIES = ['Available', 'Sold out'];
const CATEGORY_VISIBILITIES = ['Published', 'Hidden'];
const TABLE_AREAS = ['Main floor', 'Patio'];
const TABLE_STATUSES = ['Available', 'Occupied'];

function formatCategory(cat, itemCount = undefined) {
  const out = {
    id: String(cat.id || cat._id),
    name: cat.name,
    slug: cat.slug,
    displayOrder: cat.displayOrder,
    visibility: cat.visibility,
    createdAt: cat.createdAt,
    updatedAt: cat.updatedAt,
  };
  if (itemCount !== undefined) {
    out.itemsCount = itemCount;
  }
  return out;
}

function normalizeDietType(raw) {
  if (raw === undefined || raw === null) return '';
  const value = String(raw).trim().toLowerCase();
  if (!MENU_DIET_TYPES.includes(value)) {
    throw createAdminError(
      `Invalid dietType "${raw}". Allowed values: veg, egg, non_veg (or empty).`,
      400
    );
  }
  return value;
}

export function normalizeStockQuantity(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 100000) {
    throw createAdminError('stockQuantity must be a whole number between 0 and 100000, or empty.', 400);
  }
  return n;
}

function formatMenuItem(item, categoryDoc = null) {
  const cat = categoryDoc || item.category || null;
  return {
    id: String(item.id || item._id),
    slug: item.slug,
    categoryId: cat ? String(cat.id || cat._id) : String(item.categoryId),
    category: cat ? { id: String(cat.id || cat._id), name: cat.name, slug: cat.slug } : null,
    name: item.name,
    description: item.description || '',
    fullDescription: item.fullDescription || '',
    pricePaise: item.pricePaise,
    imageUrl: item.imageUrl || '',
    availability: item.availability,
    isPopular: Boolean(item.isPopular),
    dietType: item.dietType || '',
    stockQuantity: Number.isInteger(item.stockQuantity) ? item.stockQuantity : null,
    soldOutReason: item.soldOutReason || '',
    badges: (item.badges || []).map((b) => ({ label: b.label, tone: b.tone })),
    addOns: (item.addOns || []).map((a) => ({
      id: a.id,
      label: a.label,
      pricePaise: a.pricePaise,
    })),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

function formatAdminTable(table, activeOrder = null) {
  const waiter = table.assignedWaiter || null;
  return {
    id: String(table.id || table._id),
    number: table.number,
    seats: table.seats,
    area: table.area,
    status: table.status,
    activeOrderId: activeOrder
      ? String(activeOrder.id || activeOrder._id)
      : table.activeOrderId
        ? String(table.activeOrderId)
        : null,
    activeOrderNumber: activeOrder ? activeOrder.orderNumber : null,
    assignedWaiter: waiter
      ? { id: String(waiter.id || waiter._id), name: waiter.name, status: waiter.status }
      : null,
    createdAt: table.createdAt,
    updatedAt: table.updatedAt,
  };
}

async function fetchActiveOrderMap(tables) {
  const orderIds = [...new Set(tables.map((t) => t.activeOrderId).filter(Boolean).map(String))];
  if (orderIds.length === 0) return new Map();
  const orders = await prisma.order.findMany({
    where: { id: { in: orderIds } },
    select: { id: true, orderNumber: true, status: true },
  });
  return new Map(orders.map((o) => [String(o.id), o]));
}

function validateAddOns(rawAddOns) {
  if (!Array.isArray(rawAddOns)) {
    throw createAdminError('addOns must be an array.', 400);
  }
  return rawAddOns.map((entry, idx) => {
    const label = typeof entry?.label === 'string' ? entry.label.trim() : '';
    const id = typeof entry?.id === 'string' && entry.id.trim() ? slugify(entry.id) : slugify(label);
    const pricePaise = Number(entry?.pricePaise);
    if (!label || !id) {
      throw createAdminError(`addOn at index ${idx} requires a valid label.`, 400);
    }
    if (!Number.isInteger(pricePaise) || pricePaise < 0) {
      throw createAdminError(`addOn "${label}" must have a non-negative integer pricePaise.`, 400);
    }
    return { id, label, pricePaise };
  });
}

function validateBadges(rawBadges) {
  if (!Array.isArray(rawBadges)) {
    throw createAdminError('badges must be an array.', 400);
  }
  return rawBadges.map((b, idx) => {
    const label = typeof b?.label === 'string' ? b.label.trim() : '';
    const tone = ['secondary', 'warning', 'primary'].includes(b?.tone) ? b.tone : 'secondary';
    if (!label) {
      throw createAdminError(`badge at index ${idx} requires a label.`, 400);
    }
    return { label, tone };
  });
}

// ─── MENU MANAGEMENT ──────────────────────────────────────────────────────────

export async function listAdminMenu({ cafeId, query = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const { page, limit, skip } = parsePagination(query, 50, 100);
  const where = { cafeId: cafeUuid };

  if (query.categoryId !== undefined && String(query.categoryId).trim() !== '') {
    where.categoryId = toObjectId(query.categoryId, 'categoryId');
  }

  if (query.availability !== undefined && String(query.availability).trim() !== '') {
    const avail = String(query.availability).trim();
    if (!ITEM_AVAILABILITIES.includes(avail)) {
      throw createAdminError(`Invalid availability filter "${avail}".`, 400);
    }
    where.availability = avail;
  }

  if (query.search !== undefined && String(query.search).trim() !== '') {
    where.name = { contains: String(query.search).trim(), mode: 'insensitive' };
  }

  const [items, total] = await Promise.all([
    prisma.menuItem.findMany({
      where,
      orderBy: [{ isPopular: 'desc' }, { name: 'asc' }],
      skip,
      take: limit,
      include: { category: { select: { id: true, name: true, slug: true } } },
    }),
    prisma.menuItem.count({ where }),
  ]);

  return {
    items: items.map((item) => formatMenuItem(item)),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function createAdminMenuItem({ cafeId, workspaceName, user, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 120) {
    throw createAdminError('Menu item name is required (1–120 characters).', 400);
  }

  const categoryId = toObjectId(body.categoryId, 'categoryId');
  const category = await prisma.category.findFirst({
    where: { id: categoryId, cafeId: cafeUuid },
  });
  if (!category) {
    throw createAdminError('Selected category does not belong to this cafe.', 400);
  }

  const pricePaise = Number(body.pricePaise);
  if (!Number.isInteger(pricePaise) || pricePaise < 0) {
    throw createAdminError('pricePaise must be a non-negative integer.', 400);
  }

  const availability = body.availability || 'Available';
  if (!ITEM_AVAILABILITIES.includes(availability)) {
    throw createAdminError(`Invalid availability "${availability}".`, 400);
  }

  const baseSlug = slugify(body.slug || name) || `item-${Date.now()}`;
  const existingSlug = await prisma.menuItem.findUnique({
    where: { cafeId_slug: { cafeId: cafeUuid, slug: baseSlug } },
    select: { id: true },
  });
  const finalSlug = existingSlug ? `${baseSlug}-${Date.now().toString(36)}` : baseSlug;

  const initialStock = normalizeStockQuantity(body.stockQuantity);
  const created = await prisma.menuItem.create({
    data: {
      cafeId: cafeUuid,
      categoryId: category.id,
      slug: finalSlug,
      name,
      description: typeof body.description === 'string' ? body.description.trim() : '',
      fullDescription: typeof body.fullDescription === 'string' ? body.fullDescription.trim() : '',
      pricePaise,
      imageUrl: typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '',
      availability: initialStock === 0 ? 'Sold out' : availability,
      isPopular: Boolean(body.isPopular),
      dietType: normalizeDietType(body.dietType),
      stockQuantity: initialStock,
      badges: body.badges !== undefined ? validateBadges(body.badges) : [],
      addOns: body.addOns !== undefined ? validateAddOns(body.addOns) : [],
    },
  });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.menu.created',
    event: `Created menu item "${created.name}"`,
  });

  emitMenuUpdated({ cafeId: cafeUuid, action: 'created', item: created });

  return { item: formatMenuItem(created, category) };
}

export async function getAdminMenuItem({ cafeId, itemId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const itemUuid = toObjectId(itemId, 'itemId');

  const item = await prisma.menuItem.findFirst({
    where: { id: itemUuid, cafeId: cafeUuid },
    include: { category: { select: { id: true, name: true, slug: true } } },
  });
  if (!item) {
    throw createAdminError('Menu item not found.', 404);
  }

  return { item: formatMenuItem(item) };
}

export async function updateAdminMenuItem({ cafeId, workspaceName, user, itemId, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const itemUuid = toObjectId(itemId, 'itemId');

  const item = await prisma.menuItem.findFirst({ where: { id: itemUuid, cafeId: cafeUuid } });
  if (!item) {
    throw createAdminError('Menu item not found.', 404);
  }

  const data = {};

  if (body.name !== undefined) {
    const cleanName = typeof body.name === 'string' ? body.name.trim() : '';
    if (!cleanName || cleanName.length > 120) {
      throw createAdminError('Menu item name must be 1–120 characters.', 400);
    }
    data.name = cleanName;
  }

  if (body.categoryId !== undefined) {
    const nextCatId = toObjectId(body.categoryId, 'categoryId');
    const cat = await prisma.category.findFirst({ where: { id: nextCatId, cafeId: cafeUuid } });
    if (!cat) {
      throw createAdminError('Target category does not belong to this cafe.', 400);
    }
    data.categoryId = cat.id;
  }

  if (body.pricePaise !== undefined) {
    const pricePaise = Number(body.pricePaise);
    if (!Number.isInteger(pricePaise) || pricePaise < 0) {
      throw createAdminError('pricePaise must be a non-negative integer.', 400);
    }
    data.pricePaise = pricePaise;
  }

  let nextAvailability = item.availability;
  if (body.availability !== undefined) {
    if (!ITEM_AVAILABILITIES.includes(body.availability)) {
      throw createAdminError(`Invalid availability "${body.availability}".`, 400);
    }
    nextAvailability = body.availability;
    data.availability = body.availability;
  }

  if (body.description !== undefined) {
    data.description = String(body.description || '').trim();
  }
  if (body.fullDescription !== undefined) {
    data.fullDescription = String(body.fullDescription || '').trim();
  }
  if (body.imageUrl !== undefined) {
    data.imageUrl = String(body.imageUrl || '').trim();
  }
  if (body.isPopular !== undefined) {
    data.isPopular = Boolean(body.isPopular);
  }
  if (body.dietType !== undefined) {
    data.dietType = normalizeDietType(body.dietType);
  }
  if (body.stockQuantity !== undefined) {
    const sq = normalizeStockQuantity(body.stockQuantity);
    data.stockQuantity = sq;
    if (sq === 0) {
      nextAvailability = 'Sold out';
      data.availability = 'Sold out';
    } else if (sq > 0 && body.availability === undefined) {
      nextAvailability = 'Available';
      data.availability = 'Available';
    }
  }
  if (nextAvailability === 'Available') {
    data.soldOutReason = '';
  }
  if (body.badges !== undefined) {
    data.badges = validateBadges(body.badges);
  }
  if (body.addOns !== undefined) {
    data.addOns = validateAddOns(body.addOns);
  }

  const updated = await prisma.menuItem.update({
    where: { id: item.id },
    data,
    include: { category: { select: { id: true, name: true, slug: true } } },
  });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.menu.updated',
    event: `Updated menu item "${updated.name}"`,
  });

  emitMenuUpdated({ cafeId: cafeUuid, action: 'updated', item: updated });

  return { item: formatMenuItem(updated) };
}

export async function deleteAdminMenuItem({ cafeId, workspaceName, user, itemId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const itemUuid = toObjectId(itemId, 'itemId');

  const existing = await prisma.menuItem.findFirst({ where: { id: itemUuid, cafeId: cafeUuid } });
  if (!existing) {
    throw createAdminError('Menu item not found.', 404);
  }

  await prisma.menuItem.delete({ where: { id: existing.id } });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.menu.deleted',
    event: `Deleted menu item "${existing.name}"`,
  });

  emitMenuUpdated({ cafeId: cafeUuid, action: 'deleted', item: existing });

  return { deletedId: existing.id };
}

export async function updateAdminMenuAvailability({
  cafeId,
  workspaceName,
  user,
  itemId,
  availability,
}) {
  if (!ITEM_AVAILABILITIES.includes(availability)) {
    throw createAdminError(
      `Invalid availability "${availability}". Allowed: ${ITEM_AVAILABILITIES.join(', ')}.`,
      400
    );
  }

  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const itemUuid = toObjectId(itemId, 'itemId');

  const existing = await prisma.menuItem.findFirst({ where: { id: itemUuid, cafeId: cafeUuid } });
  if (!existing) {
    throw createAdminError('Menu item not found.', 404);
  }

  const data =
    availability === 'Available'
      ? {
          availability,
          soldOutReason: '',
          ...(existing.stockQuantity === 0 ? { stockQuantity: null } : {}),
        }
      : { availability };

  const updated = await prisma.menuItem.update({
    where: { id: existing.id },
    data,
    include: { category: { select: { id: true, name: true, slug: true } } },
  });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.menu.availability_updated',
    event: `Set menu item "${updated.name}" availability to ${availability}`,
  });

  emitMenuUpdated({ cafeId: cafeUuid, action: 'availability_updated', item: updated });

  return { item: formatMenuItem(updated) };
}

// ─── CATEGORY MANAGEMENT ──────────────────────────────────────────────────────

export async function listAdminCategories({ cafeId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');

  const [categories, itemCounts] = await Promise.all([
    prisma.category.findMany({
      where: { cafeId: cafeUuid },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    }),
    prisma.menuItem.groupBy({
      by: ['categoryId'],
      where: { cafeId: cafeUuid },
      _count: { _all: true },
    }),
  ]);

  const countMap = new Map(itemCounts.map((row) => [String(row.categoryId), row._count._all]));

  return {
    categories: categories.map((cat) => formatCategory(cat, countMap.get(String(cat.id)) || 0)),
  };
}

export async function createAdminCategory({ cafeId, workspaceName, user, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 80) {
    throw createAdminError('Category name is required (1–80 characters).', 400);
  }

  const slug = body.slug ? String(body.slug).trim().toLowerCase() : slugify(name);
  if (!slug || !/^[a-z0-9-]+$/.test(slug)) {
    throw createAdminError('Category slug must contain only lowercase letters, numbers, and hyphens.', 400);
  }

  const visibility = body.visibility || 'Published';
  if (!CATEGORY_VISIBILITIES.includes(visibility)) {
    throw createAdminError(`Invalid visibility "${visibility}".`, 400);
  }

  let displayOrder = body.displayOrder;
  if (displayOrder === undefined) {
    const count = await prisma.category.count({ where: { cafeId: cafeUuid } });
    displayOrder = count + 1;
  } else {
    displayOrder = Number(displayOrder);
    if (!Number.isInteger(displayOrder) || displayOrder < 0) {
      throw createAdminError('displayOrder must be a non-negative integer.', 400);
    }
  }

  try {
    const created = await prisma.category.create({
      data: {
        cafeId: cafeUuid,
        name,
        slug,
        displayOrder,
        visibility,
      },
    });

    await recordAdminAudit({
      cafeId: cafeUuid,
      workspaceName,
      user,
      action: 'admin.category.created',
      event: `Created category "${created.name}"`,
    });

    emitCategoriesUpdated({ cafeId: cafeUuid, action: 'created' });

    return { category: formatCategory(created, 0) };
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw createAdminError('A category with this slug already exists in your cafe.', 409);
    }
    throw err;
  }
}

export async function updateAdminCategory({ cafeId, workspaceName, user, categoryId, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const catUuid = toObjectId(categoryId, 'categoryId');

  const category = await prisma.category.findFirst({ where: { id: catUuid, cafeId: cafeUuid } });
  if (!category) {
    throw createAdminError('Category not found.', 404);
  }

  const data = {};

  if (body.name !== undefined) {
    const cleanName = typeof body.name === 'string' ? body.name.trim() : '';
    if (!cleanName || cleanName.length > 80) {
      throw createAdminError('Category name must be 1–80 characters.', 400);
    }
    data.name = cleanName;
  }

  if (body.slug !== undefined) {
    const slug = String(body.slug).trim().toLowerCase();
    if (!slug || !/^[a-z0-9-]+$/.test(slug)) {
      throw createAdminError('Invalid category slug format.', 400);
    }
    data.slug = slug;
  }

  if (body.visibility !== undefined) {
    if (!CATEGORY_VISIBILITIES.includes(body.visibility)) {
      throw createAdminError(`Invalid visibility "${body.visibility}".`, 400);
    }
    data.visibility = body.visibility;
  }

  if (body.displayOrder !== undefined) {
    const order = Number(body.displayOrder);
    if (!Number.isInteger(order) || order < 0) {
      throw createAdminError('displayOrder must be a non-negative integer.', 400);
    }
    data.displayOrder = order;
  }

  let updated;
  try {
    updated = await prisma.category.update({ where: { id: category.id }, data });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw createAdminError('A category with this slug already exists in your cafe.', 409);
    }
    throw err;
  }

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.category.updated',
    event: `Updated category "${updated.name}"`,
  });

  emitCategoriesUpdated({ cafeId: cafeUuid, action: 'updated' });

  const itemCount = await prisma.menuItem.count({
    where: { cafeId: cafeUuid, categoryId: updated.id },
  });
  return { category: formatCategory(updated, itemCount) };
}

export async function deleteAdminCategory({ cafeId, workspaceName, user, categoryId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const catUuid = toObjectId(categoryId, 'categoryId');

  const category = await prisma.category.findFirst({ where: { id: catUuid, cafeId: cafeUuid } });
  if (!category) {
    throw createAdminError('Category not found.', 404);
  }

  const refCount = await prisma.menuItem.count({
    where: { cafeId: cafeUuid, categoryId: category.id },
  });
  if (refCount > 0) {
    throw createAdminError('Cannot delete category while menu items still reference it.', 409);
  }

  await prisma.category.delete({ where: { id: category.id } });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.category.deleted',
    event: `Deleted category "${category.name}"`,
  });

  emitCategoriesUpdated({ cafeId: cafeUuid, action: 'deleted' });

  return { deletedId: category.id };
}

export async function reorderAdminCategories({ cafeId, workspaceName, user, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const rawIds = body.categoryIds;

  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    throw createAdminError('categoryIds array is required for reordering.', 400);
  }

  const ids = rawIds.map((id) => toObjectId(id, 'categoryId'));
  const uniqueStrs = new Set(ids);
  if (uniqueStrs.size !== ids.length) {
    throw createAdminError('categoryIds must not contain duplicates.', 400);
  }

  const owned = await prisma.category.findMany({
    where: { id: { in: ids }, cafeId: cafeUuid },
    select: { id: true },
  });

  if (owned.length !== ids.length) {
    throw createAdminError('One or more categories do not belong to this cafe.', 404);
  }

  await withTransaction(async (tx) => {
    for (let index = 0; index < ids.length; index += 1) {
      await tx.category.update({
        where: { id: ids[index] },
        data: { displayOrder: index + 1 },
      });
    }
  });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.category.reordered',
    event: 'Reordered cafe menu categories',
  });

  emitCategoriesUpdated({ cafeId: cafeUuid, action: 'reordered' });

  return listAdminCategories({ cafeId });
}

// ─── TABLE MANAGEMENT ─────────────────────────────────────────────────────────

async function resolveAssignedWaiter(cafeUuid, waiterId) {
  if (waiterId === null || waiterId === '') {
    return null;
  }
  const waiterUuid = toObjectId(waiterId, 'waiterId');
  const waiter = await prisma.user.findFirst({
    where: { id: waiterUuid, cafeId: cafeUuid, role: 'waiter' },
  });
  if (!waiter) {
    throw createAdminError('Assigned waiter not found in this cafe.', 400);
  }
  if (!isLoginAllowed(waiter)) {
    throw createAdminError('Assigned waiter account is not active.', 400);
  }
  return waiter.id;
}

export async function listAdminTables({ cafeId, query = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const { page, limit, skip } = parsePagination(query, 50, 100);
  const where = { cafeId: cafeUuid, retiredAt: null };

  if (query.area) {
    if (!TABLE_AREAS.includes(query.area)) {
      throw createAdminError(`Invalid area "${query.area}".`, 400);
    }
    where.area = query.area;
  }

  if (query.status) {
    if (!TABLE_STATUSES.includes(query.status)) {
      throw createAdminError(`Invalid status "${query.status}".`, 400);
    }
    where.status = query.status;
  }

  const [tables, total] = await Promise.all([
    prisma.table.findMany({
      where,
      orderBy: { number: 'asc' },
      skip,
      take: limit,
      include: { assignedWaiter: { select: { id: true, name: true, status: true } } },
    }),
    prisma.table.count({ where }),
  ]);

  const [activeOrderMap, sessions] = await Promise.all([
    fetchActiveOrderMap(tables),
    findOpenSessionsByTable(
      cafeUuid,
      tables.map((table) => table.id)
    ),
  ]);

  return {
    tables: tables.map((table) => {
      const session = sessions.get(String(table.id));
      const activeOrder = table.activeOrderId ? activeOrderMap.get(String(table.activeOrderId)) : null;
      return {
        ...formatAdminTable(table, activeOrder),
        session: session
          ? {
              number: session.number,
              status: session.status,
              participantCount: (session.participants || []).length,
              orderCount: session.orderCount || 0,
            }
          : null,
      };
    }),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function createAdminTable({ cafeId, workspaceName, user, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await getCafeBasics(cafeUuid);

  const rawNumber =
    typeof body.number === 'string' || typeof body.number === 'number'
      ? String(body.number).trim()
      : '';
  if (!rawNumber || rawNumber.length > 10) {
    throw createAdminError('Valid table number is required.', 400);
  }
  const number = /^\d+$/.test(rawNumber) ? rawNumber.padStart(2, '0') : rawNumber;

  const seats = Number(body.seats);
  if (!Number.isInteger(seats) || seats < 1 || seats > 32) {
    throw createAdminError('seats must be an integer between 1 and 32.', 400);
  }

  const area = body.area || 'Main floor';
  if (!TABLE_AREAS.includes(area)) {
    throw createAdminError(`Invalid area "${area}".`, 400);
  }

  const assignedWaiterId =
    body.assignedWaiterId !== undefined
      ? await resolveAssignedWaiter(cafeUuid, body.assignedWaiterId)
      : null;

  const rawQrToken = crypto.randomBytes(24).toString('hex');
  const newTableId = crypto.randomUUID();

  try {
    const created = await prisma.table.create({
      data: {
        id: newTableId,
        cafeId: cafeUuid,
        number,
        seats,
        area,
        status: 'Available',
        assignedWaiterId,
        qrTokenHash: hashQrToken(rawQrToken),
        qrTokenEncrypted: encryptQrToken(rawQrToken, { cafeId: cafeUuid, tableId: newTableId }),
        qrConfig: {
          destinationPath: `/customer/welcome?cafe=${cafe.slug}&table=${number}`,
          printFormat: 'Table tent · A6',
          brandColor: '#173F35',
          scansToday: 0,
          lastGeneratedAt: new Date().toISOString(),
          version: 1,
          revokedAt: null,
        },
      },
      include: { assignedWaiter: { select: { id: true, name: true, status: true } } },
    });

    await recordAdminAudit({
      cafeId: cafeUuid,
      workspaceName,
      user,
      action: 'admin.table.created',
      event: `Created Table ${created.number}`,
      tableNumber: created.number,
    });

    emitTableStatusUpdated({ cafeId: cafeUuid, table: created });

    return { table: formatAdminTable(created) };
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw createAdminError(`Table "${number}" already exists in this cafe.`, 409);
    }
    throw err;
  }
}

export async function getAdminTable({ cafeId, tableId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const tableUuid = toObjectId(tableId, 'tableId');

  const table = await prisma.table.findFirst({
    where: { id: tableUuid, cafeId: cafeUuid, retiredAt: null },
    include: { assignedWaiter: { select: { id: true, name: true, status: true } } },
  });

  if (!table) {
    throw createAdminError('Table not found.', 404);
  }

  const activeOrder = table.activeOrderId
    ? await prisma.order.findUnique({
        where: { id: table.activeOrderId },
        select: { id: true, orderNumber: true, status: true },
      })
    : null;

  return { table: formatAdminTable(table, activeOrder) };
}

/** The table's guests still owe money: closing their session would hide the bill. */
async function assertNothingOwed({ cafeId, tableId, action }, tx = null) {
  const session = await findOpenSession({ cafeId, tableId }, tx);
  const unpaid = session ? await findUnpaidSessionOrders(session, tx) : [];
  if (unpaid.length > 0) {
    const numbers = unpaid.map((o) => `#${o.orderNumber}`).join(', ');
    throw createAdminError(`Cannot ${action}: ${numbers} not paid yet. Settle the bill first.`, 409);
  }
}

export async function updateAdminTable({ cafeId, workspaceName, user, tableId, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const tableUuid = toObjectId(tableId, 'tableId');

  const table = await prisma.table.findFirst({ where: { id: tableUuid, cafeId: cafeUuid, retiredAt: null } });
  if (!table) {
    throw createAdminError('Table not found.', 404);
  }
  let freedByHand = false;
  const data = {};

  if (body.number !== undefined) {
    const rawNum = String(body.number || '').trim();
    if (!rawNum) throw createAdminError('Invalid table number.', 400);
    data.number = /^\d+$/.test(rawNum) ? rawNum.padStart(2, '0') : rawNum;
  }

  if (body.seats !== undefined) {
    const seats = Number(body.seats);
    if (!Number.isInteger(seats) || seats < 1 || seats > 32) {
      throw createAdminError('seats must be an integer between 1 and 32.', 400);
    }
    data.seats = seats;
  }

  if (body.area !== undefined) {
    if (!TABLE_AREAS.includes(body.area)) {
      throw createAdminError(`Invalid area "${body.area}".`, 400);
    }
    data.area = body.area;
  }

  if (body.status !== undefined) {
    if (!TABLE_STATUSES.includes(body.status)) {
      throw createAdminError(`Invalid status "${body.status}".`, 400);
    }
    if (body.status === 'Available' && table.activeOrderId) {
      throw createAdminError(
        'Cannot manually mark table Available while it still has an active order.',
        409
      );
    }
    if (body.status === 'Available' && table.status !== 'Available') {
      await assertNothingOwed({ cafeId: cafeUuid, tableId: table.id, action: 'free this table' });
      data.sittingStartedAt = new Date();
      freedByHand = true;
    }
    data.status = body.status;
  }

  if (body.assignedWaiterId !== undefined) {
    data.assignedWaiterId = await resolveAssignedWaiter(cafeUuid, body.assignedWaiterId);
  }

  let updated;
  try {
    updated = await prisma.table.update({
      where: { id: table.id },
      data,
      include: { assignedWaiter: { select: { id: true, name: true, status: true } } },
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw createAdminError(`Table "${data.number || table.number}" already exists in this cafe.`, 409);
    }
    throw err;
  }

  const activeOrder = updated.activeOrderId
    ? await prisma.order.findUnique({
        where: { id: updated.activeOrderId },
        select: { id: true, orderNumber: true, status: true },
      })
    : null;

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.table.updated',
    event: `Updated Table ${updated.number}`,
    tableNumber: updated.number,
  });

  emitTableStatusUpdated({ cafeId: cafeUuid, table: updated });
  if (freedByHand) {
    await closeOpenSessionForTable({ cafeId: cafeUuid, tableId: updated.id, reason: 'table_freed', user });
  }

  return { table: formatAdminTable(updated, activeOrder) };
}

/**
 * Takes a table off the floor. The row stays, so its orders, bills and payments keep their history;
 * its number becomes free for a new table and its QR code stops working.
 */
export async function deleteAdminTable({ cafeId, workspaceName, user, tableId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const tableUuid = toObjectId(tableId, 'tableId');

  const table = await prisma.table.findFirst({ where: { id: tableUuid, cafeId: cafeUuid, retiredAt: null } });
  if (!table) {
    throw createAdminError('Table not found.', 404);
  }

  if (table.activeOrderId) {
    throw createAdminError('Cannot delete a table with an active order.', 409);
  }

  const activeOrderExists = await prisma.order.findFirst({
    where: {
      cafeId: cafeUuid,
      tableId: table.id,
      status: { in: ACTIVE_ORDER_STATUSES },
    },
    select: { id: true },
  });
  if (activeOrderExists) {
    throw createAdminError('Cannot delete a table with active orders.', 409);
  }

  await withTransaction(async (tx) => {
    await assertNothingOwed({ cafeId: cafeUuid, tableId: table.id, action: 'delete this table' }, tx);
    // A new order sets activeOrderId on this row, so an order placed meanwhile stops the removal
    const retired = await tx.table.updateMany({
      where: { id: table.id, retiredAt: null, activeOrderId: null },
      data: {
        ...buildRevokedQrFields(table.qrConfig || {}),
        retiredAt: new Date(),
        number: `${table.number} (removed ${table.id})`,
        status: 'Available',
        assignedWaiterId: null,
      },
    });
    if (retired.count !== 1) {
      throw createAdminError('Cannot delete a table with an active order.', 409);
    }
    await closeOpenSessionForTable(
      { cafeId: cafeUuid, tableId: table.id, reason: 'table_deleted', user },
      tx
    );
  });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.table.deleted',
    event: `Deleted Table ${table.number}`,
    tableNumber: table.number,
  });

  return { deletedId: table.id };
}

export async function assignWaiterToTable({ cafeId, workspaceName, user, tableId, waiterId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const tableUuid = toObjectId(tableId, 'tableId');

  const table = await prisma.table.findFirst({ where: { id: tableUuid, cafeId: cafeUuid, retiredAt: null } });
  if (!table) {
    throw createAdminError('Table not found.', 404);
  }

  const assignedWaiterId = await resolveAssignedWaiter(cafeUuid, waiterId);
  const updated = await prisma.table.update({
    where: { id: table.id },
    data: { assignedWaiterId },
    include: { assignedWaiter: { select: { id: true, name: true, status: true } } },
  });

  const activeOrder = updated.activeOrderId
    ? await prisma.order.findUnique({
        where: { id: updated.activeOrderId },
        select: { id: true, orderNumber: true, status: true },
      })
    : null;

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.table.waiter_assigned',
    event: `Updated waiter assignment for Table ${updated.number}`,
    tableNumber: updated.number,
  });

  emitTableStatusUpdated({ cafeId: cafeUuid, table: updated });

  return { table: formatAdminTable(updated, activeOrder) };
}

// ─── QR CODE MANAGEMENT ───────────────────────────────────────────────────────

function formatQrSummary(table, cafeSlug) {
  const destinationPath =
    table.qrConfig?.destinationPath || `/customer/welcome?cafe=${cafeSlug}&table=${table.number}`;
  return {
    tableId: String(table.id || table._id),
    tableNumber: table.number,
    area: table.area,
    seats: table.seats,
    status: table.status,
    destinationPath,
    printFormat: table.qrConfig?.printFormat || 'Table tent · A6',
    brandColor: table.qrConfig?.brandColor || '#173F35',
    version: table.qrConfig?.version || 1,
    scansToday: table.qrConfig?.scansToday || 0,
    lastGeneratedAt: table.qrConfig?.lastGeneratedAt || null,
    revokedAt: table.qrConfig?.revokedAt || null,
    isRevoked: Boolean(table.qrConfig?.revokedAt) || !table.qrTokenHash,
    canShow: Boolean(table.qrTokenHash && table.qrTokenEncrypted && !table.qrConfig?.revokedAt),
  };
}

function buildCustomerQrUrl(cafeSlug, tableNumber, rawToken) {
  return `/customer/welcome?cafe=${cafeSlug}&table=${tableNumber}&token=${rawToken}`;
}

export async function listAdminQrCodes({ cafeId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const [cafe, tables] = await Promise.all([
    getCafeBasics(cafeUuid),
    prisma.table.findMany({
      where: { cafeId: cafeUuid, retiredAt: null },
      orderBy: { number: 'asc' },
    }),
  ]);

  return {
    qrCodes: tables.map((t) => formatQrSummary(t, cafe.slug)),
  };
}

export async function getTableQrCode({ cafeId, tableId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const tableUuid = toObjectId(tableId, 'tableId');

  const [cafe, table] = await Promise.all([
    getCafeBasics(cafeUuid),
    prisma.table.findFirst({ where: { id: tableUuid, cafeId: cafeUuid, retiredAt: null } }),
  ]);

  if (!table) {
    throw createAdminError('Table not found.', 404);
  }

  const qr = formatQrSummary(table, cafe.slug);
  if (!qr.canShow) {
    return { qr, qrToken: null, customerQrUrl: null };
  }

  let rawToken;
  try {
    rawToken = decryptQrToken(table.qrTokenEncrypted, { cafeId: cafeUuid, tableId: table.id });
  } catch {
    rawToken = null;
  }

  if (!rawToken || hashQrToken(rawToken) !== table.qrTokenHash) {
    return { qr: { ...qr, canShow: false }, qrToken: null, customerQrUrl: null };
  }

  return {
    qr,
    qrToken: rawToken,
    customerQrUrl: buildCustomerQrUrl(cafe.slug, table.number, rawToken),
  };
}

export async function regenerateTableQrCode({ cafeId, workspaceName, user, tableId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const tableUuid = toObjectId(tableId, 'tableId');

  const [cafe, table] = await Promise.all([
    getCafeBasics(cafeUuid),
    prisma.table.findFirst({ where: { id: tableUuid, cafeId: cafeUuid, retiredAt: null } }),
  ]);

  if (!table) {
    throw createAdminError('Table not found.', 404);
  }

  const { rawToken, qrTokenHash, qrTokenEncrypted, qrConfig } = buildRegeneratedQrFields({
    cafeId: cafeUuid,
    tableId: table.id,
    currentQrConfig: {
      ...(table.qrConfig || {}),
      destinationPath: `/customer/welcome?cafe=${cafe.slug}&table=${table.number}`,
    },
  });

  const updated = await prisma.table.update({
    where: { id: table.id },
    data: { qrTokenHash, qrTokenEncrypted, qrConfig },
  });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.qr.regenerated',
    event: `Regenerated QR code for Table ${updated.number} (v${qrConfig.version})`,
    tableNumber: updated.number,
  });

  const customerQrUrl = buildCustomerQrUrl(cafe.slug, updated.number, rawToken);

  return {
    qr: formatQrSummary(updated, cafe.slug),
    qrToken: rawToken,
    customerQrUrl,
  };
}

export async function revokeTableQrCode({ cafeId, workspaceName, user, tableId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const tableUuid = toObjectId(tableId, 'tableId');

  const [cafe, table] = await Promise.all([
    getCafeBasics(cafeUuid),
    prisma.table.findFirst({ where: { id: tableUuid, cafeId: cafeUuid, retiredAt: null } }),
  ]);

  if (!table) {
    throw createAdminError('Table not found.', 404);
  }

  const revoked = buildRevokedQrFields(table.qrConfig || {});
  const updated = await prisma.table.update({
    where: { id: table.id },
    data: revoked,
  });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.qr.revoked',
    event: `Revoked QR code for Table ${updated.number}`,
    tableNumber: updated.number,
  });

  return {
    qr: formatQrSummary(updated, cafe.slug),
  };
}
