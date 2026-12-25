import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Cafe } from '../../models/Cafe.js';
import { Category } from '../../models/Category.js';
import { MenuItem, MENU_DIET_TYPES } from '../../models/MenuItem.js';
import { Order } from '../../models/Order.js';
import { Table } from '../../models/Table.js';
import { User } from '../../models/User.js';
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
import { closeOpenSessionForTable, findOpenSessionsByTable } from '../tableSessionService.js';

const ITEM_AVAILABILITIES = ['Available', 'Sold out'];
const CATEGORY_VISIBILITIES = ['Published', 'Hidden'];
const TABLE_AREAS = ['Main floor', 'Patio'];
const TABLE_STATUSES = ['Available', 'Occupied'];

function formatCategory(cat, itemCount = undefined) {
  const out = {
    id: cat._id.toString(),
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

/** Stock count: null/'' disables tracking; otherwise integer 0–100000. */
export function normalizeStockQuantity(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 100000) {
    throw createAdminError('stockQuantity must be a whole number between 0 and 100000, or empty.', 400);
  }
  return n;
}

function formatMenuItem(item, categoryDoc = null) {
  const cat =
    categoryDoc ||
    (item.categoryId && typeof item.categoryId === 'object' && item.categoryId.name
      ? item.categoryId
      : null);

  return {
    id: item._id.toString(),
    slug: item.slug,
    categoryId: cat ? cat._id.toString() : item.categoryId.toString(),
    category: cat ? { id: cat._id.toString(), name: cat.name, slug: cat.slug } : null,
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

function formatAdminTable(table) {
  const activeOrder =
    table.activeOrderId && typeof table.activeOrderId === 'object' && table.activeOrderId.orderNumber
      ? table.activeOrderId
      : null;
  const waiter =
    table.assignedWaiterId && typeof table.assignedWaiterId === 'object' && table.assignedWaiterId.name
      ? table.assignedWaiterId
      : null;

  return {
    id: table._id.toString(),
    number: table.number,
    seats: table.seats,
    area: table.area,
    status: table.status,
    activeOrderId: activeOrder ? activeOrder._id.toString() : table.activeOrderId?.toString() || null,
    activeOrderNumber: activeOrder ? activeOrder.orderNumber : null,
    assignedWaiter: waiter
      ? { id: waiter._id.toString(), name: waiter.name, status: waiter.status }
      : null,
    createdAt: table.createdAt,
    updatedAt: table.updatedAt,
  };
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
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const { page, limit, skip } = parsePagination(query, 50, 100);
  const filter = { cafeId: cafeObjectId };

  if (query.categoryId !== undefined && String(query.categoryId).trim() !== '') {
    filter.categoryId = toObjectId(query.categoryId, 'categoryId');
  }

  if (query.availability !== undefined && String(query.availability).trim() !== '') {
    const avail = String(query.availability).trim();
    if (!ITEM_AVAILABILITIES.includes(avail)) {
      throw createAdminError(`Invalid availability filter "${avail}".`, 400);
    }
    filter.availability = avail;
  }

  if (query.search !== undefined && String(query.search).trim() !== '') {
    const escaped = String(query.search)
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.name = { $regex: escaped, $options: 'i' };
  }

  const [items, total] = await Promise.all([
    MenuItem.find(filter)
      .sort({ isPopular: -1, name: 1 })
      .skip(skip)
      .limit(limit)
      .populate('categoryId', '_id name slug'),
    MenuItem.countDocuments(filter),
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
  const cafeObjectId = toObjectId(cafeId, 'cafeId');

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 120) {
    throw createAdminError('Menu item name is required (1–120 characters).', 400);
  }

  const categoryId = toObjectId(body.categoryId, 'categoryId');
  const category = await Category.findOne({ _id: categoryId, cafeId: cafeObjectId });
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
  const existingSlug = await MenuItem.exists({ cafeId: cafeObjectId, slug: baseSlug });
  const finalSlug = existingSlug ? `${baseSlug}-${Date.now().toString(36)}` : baseSlug;

  const initialStock = normalizeStockQuantity(body.stockQuantity);
  const created = await MenuItem.create({
    cafeId: cafeObjectId,
    categoryId: category._id,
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
  });

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user,
    action: 'admin.menu.created',
    event: `Created menu item "${created.name}"`,
  });

  emitMenuUpdated({ cafeId: cafeObjectId, action: 'created', item: created });

  return { item: formatMenuItem(created, category) };
}

export async function getAdminMenuItem({ cafeId, itemId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const itemObjectId = toObjectId(itemId, 'itemId');

  const item = await MenuItem.findOne({ _id: itemObjectId, cafeId: cafeObjectId }).populate(
    'categoryId',
    '_id name slug'
  );
  if (!item) {
    throw createAdminError('Menu item not found.', 404);
  }

  return { item: formatMenuItem(item) };
}

export async function updateAdminMenuItem({ cafeId, workspaceName, user, itemId, body = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const itemObjectId = toObjectId(itemId, 'itemId');

  const item = await MenuItem.findOne({ _id: itemObjectId, cafeId: cafeObjectId });
  if (!item) {
    throw createAdminError('Menu item not found.', 404);
  }

  if (body.name !== undefined) {
    const cleanName = typeof body.name === 'string' ? body.name.trim() : '';
    if (!cleanName || cleanName.length > 120) {
      throw createAdminError('Menu item name must be 1–120 characters.', 400);
    }
    item.name = cleanName;
  }

  if (body.categoryId !== undefined) {
    const nextCatId = toObjectId(body.categoryId, 'categoryId');
    const cat = await Category.findOne({ _id: nextCatId, cafeId: cafeObjectId });
    if (!cat) {
      throw createAdminError('Target category does not belong to this cafe.', 400);
    }
    item.categoryId = cat._id;
  }

  if (body.pricePaise !== undefined) {
    const pricePaise = Number(body.pricePaise);
    if (!Number.isInteger(pricePaise) || pricePaise < 0) {
      throw createAdminError('pricePaise must be a non-negative integer.', 400);
    }
    item.pricePaise = pricePaise;
  }

  if (body.availability !== undefined) {
    if (!ITEM_AVAILABILITIES.includes(body.availability)) {
      throw createAdminError(`Invalid availability "${body.availability}".`, 400);
    }
    item.availability = body.availability;
  }

  if (body.description !== undefined) {
    item.description = String(body.description || '').trim();
  }
  if (body.fullDescription !== undefined) {
    item.fullDescription = String(body.fullDescription || '').trim();
  }
  if (body.imageUrl !== undefined) {
    item.imageUrl = String(body.imageUrl || '').trim();
  }
  if (body.isPopular !== undefined) {
    item.isPopular = Boolean(body.isPopular);
  }
  if (body.dietType !== undefined) {
    item.dietType = normalizeDietType(body.dietType);
  }
  if (body.stockQuantity !== undefined) {
    item.stockQuantity = normalizeStockQuantity(body.stockQuantity);
    if (item.stockQuantity === 0) {
      item.availability = 'Sold out';
    } else if (item.stockQuantity > 0 && body.availability === undefined) {
      item.availability = 'Available';
    }
  }
  if (item.availability === 'Available') {
    item.soldOutReason = '';
  }
  if (body.badges !== undefined) {
    item.badges = validateBadges(body.badges);
  }
  if (body.addOns !== undefined) {
    item.addOns = validateAddOns(body.addOns);
  }

  await item.save();
  await item.populate('categoryId', '_id name slug');

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user,
    action: 'admin.menu.updated',
    event: `Updated menu item "${item.name}"`,
  });

  emitMenuUpdated({ cafeId: cafeObjectId, action: 'updated', item });

  return { item: formatMenuItem(item) };
}

export async function deleteAdminMenuItem({ cafeId, workspaceName, user, itemId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const itemObjectId = toObjectId(itemId, 'itemId');

  const deleted = await MenuItem.findOneAndDelete({ _id: itemObjectId, cafeId: cafeObjectId });
  if (!deleted) {
    throw createAdminError('Menu item not found.', 404);
  }

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user,
    action: 'admin.menu.deleted',
    event: `Deleted menu item "${deleted.name}"`,
  });

  emitMenuUpdated({ cafeId: cafeObjectId, action: 'deleted', item: deleted });

  return { deletedId: deleted._id.toString() };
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

  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const itemObjectId = toObjectId(itemId, 'itemId');

  const updated = await MenuItem.findOneAndUpdate(
    { _id: itemObjectId, cafeId: cafeObjectId },
    availability === 'Available'
      ? [
          {
            $set: {
              availability,
              soldOutReason: '',
              // Re-enabling an item with 0 stock switches stock tracking off
              stockQuantity: {
                $cond: [{ $eq: ['$stockQuantity', 0] }, null, '$stockQuantity'],
              },
            },
          },
        ]
      : { $set: { availability } },
    { new: true }
  ).populate('categoryId', '_id name slug');

  if (!updated) {
    throw createAdminError('Menu item not found.', 404);
  }

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user,
    action: 'admin.menu.availability_updated',
    event: `Set menu item "${updated.name}" availability to ${availability}`,
  });

  emitMenuUpdated({ cafeId: cafeObjectId, action: 'availability_updated', item: updated });

  return { item: formatMenuItem(updated) };
}

// ─── CATEGORY MANAGEMENT ──────────────────────────────────────────────────────

export async function listAdminCategories({ cafeId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');

  const [categories, itemCounts] = await Promise.all([
    Category.find({ cafeId: cafeObjectId }).sort({ displayOrder: 1, name: 1 }),
    MenuItem.aggregate([
      { $match: { cafeId: cafeObjectId } },
      { $group: { _id: '$categoryId', count: { $sum: 1 } } },
    ]),
  ]);

  const countMap = new Map(itemCounts.map((row) => [row._id.toString(), row.count]));

  return {
    categories: categories.map((cat) => formatCategory(cat, countMap.get(cat._id.toString()) || 0)),
  };
}

export async function createAdminCategory({ cafeId, workspaceName, user, body = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');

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
    const count = await Category.countDocuments({ cafeId: cafeObjectId });
    displayOrder = count + 1;
  } else {
    displayOrder = Number(displayOrder);
    if (!Number.isInteger(displayOrder) || displayOrder < 0) {
      throw createAdminError('displayOrder must be a non-negative integer.', 400);
    }
  }

  try {
    const created = await Category.create({
      cafeId: cafeObjectId,
      name,
      slug,
      displayOrder,
      visibility,
    });

    await recordAdminAudit({
      cafeId,
      workspaceName,
      user,
      action: 'admin.category.created',
      event: `Created category "${created.name}"`,
    });

    emitCategoriesUpdated({ cafeId: cafeObjectId, action: 'created' });

    return { category: formatCategory(created, 0) };
  } catch (err) {
    if (err?.code === 11000) {
      throw createAdminError('A category with this slug already exists in your cafe.', 409);
    }
    throw err;
  }
}

export async function updateAdminCategory({ cafeId, workspaceName, user, categoryId, body = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const catObjectId = toObjectId(categoryId, 'categoryId');

  const category = await Category.findOne({ _id: catObjectId, cafeId: cafeObjectId });
  if (!category) {
    throw createAdminError('Category not found.', 404);
  }

  if (body.name !== undefined) {
    const cleanName = typeof body.name === 'string' ? body.name.trim() : '';
    if (!cleanName || cleanName.length > 80) {
      throw createAdminError('Category name must be 1–80 characters.', 400);
    }
    category.name = cleanName;
  }

  if (body.slug !== undefined) {
    const slug = String(body.slug).trim().toLowerCase();
    if (!slug || !/^[a-z0-9-]+$/.test(slug)) {
      throw createAdminError('Invalid category slug format.', 400);
    }
    category.slug = slug;
  }

  if (body.visibility !== undefined) {
    if (!CATEGORY_VISIBILITIES.includes(body.visibility)) {
      throw createAdminError(`Invalid visibility "${body.visibility}".`, 400);
    }
    category.visibility = body.visibility;
  }

  if (body.displayOrder !== undefined) {
    const order = Number(body.displayOrder);
    if (!Number.isInteger(order) || order < 0) {
      throw createAdminError('displayOrder must be a non-negative integer.', 400);
    }
    category.displayOrder = order;
  }

  try {
    await category.save();
  } catch (err) {
    if (err?.code === 11000) {
      throw createAdminError('A category with this slug already exists in your cafe.', 409);
    }
    throw err;
  }

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user,
    action: 'admin.category.updated',
    event: `Updated category "${category.name}"`,
  });

  emitCategoriesUpdated({ cafeId: cafeObjectId, action: 'updated' });

  const itemCount = await MenuItem.countDocuments({ cafeId: cafeObjectId, categoryId: category._id });
  return { category: formatCategory(category, itemCount) };
}

export async function deleteAdminCategory({ cafeId, workspaceName, user, categoryId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const catObjectId = toObjectId(categoryId, 'categoryId');

  const category = await Category.findOne({ _id: catObjectId, cafeId: cafeObjectId });
  if (!category) {
    throw createAdminError('Category not found.', 404);
  }

  const refCount = await MenuItem.countDocuments({
    cafeId: cafeObjectId,
    categoryId: category._id,
  });
  if (refCount > 0) {
    throw createAdminError(
      'Cannot delete category while menu items still reference it.',
      409
    );
  }

  await Category.deleteOne({ _id: category._id, cafeId: cafeObjectId });

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user,
    action: 'admin.category.deleted',
    event: `Deleted category "${category.name}"`,
  });

  emitCategoriesUpdated({ cafeId: cafeObjectId, action: 'deleted' });

  return { deletedId: category._id.toString() };
}

export async function reorderAdminCategories({ cafeId, workspaceName, user, body = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const rawIds = body.categoryIds;

  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    throw createAdminError('categoryIds array is required for reordering.', 400);
  }

  const objectIds = rawIds.map((id) => toObjectId(id, 'categoryId'));
  const uniqueStrs = new Set(objectIds.map((o) => o.toString()));
  if (uniqueStrs.size !== objectIds.length) {
    throw createAdminError('categoryIds must not contain duplicates.', 400);
  }

  const owned = await Category.find({
    _id: { $in: objectIds },
    cafeId: cafeObjectId,
  }).select('_id');

  if (owned.length !== objectIds.length) {
    throw createAdminError('One or more categories do not belong to this cafe.', 404);
  }

  const bulkOps = objectIds.map((catId, index) => ({
    updateOne: {
      filter: { _id: catId, cafeId: cafeObjectId },
      update: { $set: { displayOrder: index + 1 } },
    },
  }));

  await Category.bulkWrite(bulkOps);

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user,
    action: 'admin.category.reordered',
    event: 'Reordered cafe menu categories',
  });

  emitCategoriesUpdated({ cafeId: cafeObjectId, action: 'reordered' });

  return listAdminCategories({ cafeId });
}

// ─── TABLE MANAGEMENT ─────────────────────────────────────────────────────────

async function resolveAssignedWaiter(cafeObjectId, waiterId) {
  if (waiterId === null || waiterId === '') {
    return null;
  }
  const waiterObjectId = toObjectId(waiterId, 'waiterId');
  const waiter = await User.findOne({
    _id: waiterObjectId,
    cafeId: cafeObjectId,
    role: 'waiter',
  });
  if (!waiter) {
    throw createAdminError('Assigned waiter not found in this cafe.', 400);
  }
  if (!waiter.isLoginAllowed()) {
    throw createAdminError('Assigned waiter account is not active.', 400);
  }
  return waiter._id;
}

export async function listAdminTables({ cafeId, query = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const { page, limit, skip } = parsePagination(query, 50, 100);
  const filter = { cafeId: cafeObjectId };

  if (query.area) {
    if (!TABLE_AREAS.includes(query.area)) {
      throw createAdminError(`Invalid area "${query.area}".`, 400);
    }
    filter.area = query.area;
  }

  if (query.status) {
    if (!TABLE_STATUSES.includes(query.status)) {
      throw createAdminError(`Invalid status "${query.status}".`, 400);
    }
    filter.status = query.status;
  }

  const [tables, total] = await Promise.all([
    Table.find(filter)
      .sort({ number: 1 })
      .skip(skip)
      .limit(limit)
      .populate('activeOrderId', '_id orderNumber status')
      .populate('assignedWaiterId', '_id name status'),
    Table.countDocuments(filter),
  ]);

  const sessions = await findOpenSessionsByTable(
    cafeObjectId,
    tables.map((table) => table._id)
  );

  return {
    tables: tables.map((table) => {
      const session = sessions.get(String(table._id));
      return {
        ...formatAdminTable(table),
        // The group currently at the table (phones joined, orders), or null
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
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const cafe = await getCafeBasics(cafeObjectId);

  const rawNumber = typeof body.number === 'string' || typeof body.number === 'number'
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
      ? await resolveAssignedWaiter(cafeObjectId, body.assignedWaiterId)
      : null;

  const rawQrToken = crypto.randomBytes(24).toString('hex');
  const newTableId = new mongoose.Types.ObjectId();

  try {
    const created = await Table.create({
      _id: newTableId,
      cafeId: cafeObjectId,
      number,
      seats,
      area,
      status: 'Available',
      assignedWaiterId,
      qrTokenHash: Table.hashQrToken(rawQrToken),
      qrTokenEncrypted: encryptQrToken(rawQrToken, { cafeId: cafeObjectId, tableId: newTableId }),
      qrConfig: {
        destinationPath: `/customer/welcome?cafe=${cafe.slug}&table=${number}`,
        lastGeneratedAt: new Date(),
        version: 1,
        revokedAt: null,
      },
    });

    await created.populate('assignedWaiterId', '_id name status');

    await recordAdminAudit({
      cafeId,
      workspaceName,
      user,
      action: 'admin.table.created',
      event: `Created Table ${created.number}`,
      tableNumber: created.number,
    });

    emitTableStatusUpdated({ cafeId: cafeObjectId, table: created });

    return { table: formatAdminTable(created) };
  } catch (err) {
    if (err?.code === 11000) {
      throw createAdminError(`Table "${number}" already exists in this cafe.`, 409);
    }
    throw err;
  }
}

export async function getAdminTable({ cafeId, tableId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const tableObjectId = toObjectId(tableId, 'tableId');

  const table = await Table.findOne({ _id: tableObjectId, cafeId: cafeObjectId })
    .populate('activeOrderId', '_id orderNumber status')
    .populate('assignedWaiterId', '_id name status');

  if (!table) {
    throw createAdminError('Table not found.', 404);
  }

  return { table: formatAdminTable(table) };
}

export async function updateAdminTable({ cafeId, workspaceName, user, tableId, body = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const tableObjectId = toObjectId(tableId, 'tableId');

  const table = await Table.findOne({ _id: tableObjectId, cafeId: cafeObjectId });
  if (!table) {
    throw createAdminError('Table not found.', 404);
  }
  let freedByHand = false;

  if (body.number !== undefined) {
    const rawNum = String(body.number || '').trim();
    if (!rawNum) throw createAdminError('Invalid table number.', 400);
    table.number = /^\d+$/.test(rawNum) ? rawNum.padStart(2, '0') : rawNum;
  }

  if (body.seats !== undefined) {
    const seats = Number(body.seats);
    if (!Number.isInteger(seats) || seats < 1 || seats > 32) {
      throw createAdminError('seats must be an integer between 1 and 32.', 400);
    }
    table.seats = seats;
  }

  if (body.area !== undefined) {
    if (!TABLE_AREAS.includes(body.area)) {
      throw createAdminError(`Invalid area "${body.area}".`, 400);
    }
    table.area = body.area;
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
      // Freed by hand: whoever sits here next starts a fresh visit
      table.sittingStartedAt = new Date();
      freedByHand = true;
    }
    table.status = body.status;
  }

  if (body.assignedWaiterId !== undefined) {
    table.assignedWaiterId = await resolveAssignedWaiter(cafeObjectId, body.assignedWaiterId);
  }

  try {
    await table.save();
  } catch (err) {
    if (err?.code === 11000) {
      throw createAdminError(`Table "${table.number}" already exists in this cafe.`, 409);
    }
    throw err;
  }

  await table.populate('activeOrderId', '_id orderNumber status');
  await table.populate('assignedWaiterId', '_id name status');

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user,
    action: 'admin.table.updated',
    event: `Updated Table ${table.number}`,
    tableNumber: table.number,
  });

  emitTableStatusUpdated({ cafeId: cafeObjectId, table });
  if (freedByHand) {
    await closeOpenSessionForTable({ cafeId: cafeObjectId, tableId: table._id, reason: 'table_freed', user });
  }

  return { table: formatAdminTable(table) };
}

export async function deleteAdminTable({ cafeId, workspaceName, user, tableId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const tableObjectId = toObjectId(tableId, 'tableId');

  const table = await Table.findOne({ _id: tableObjectId, cafeId: cafeObjectId });
  if (!table) {
    throw createAdminError('Table not found.', 404);
  }

  if (table.activeOrderId) {
    throw createAdminError('Cannot delete a table with an active order.', 409);
  }

  const activeOrderExists = await Order.exists({
    cafeId: cafeObjectId,
    tableId: table._id,
    status: { $in: ACTIVE_ORDER_STATUSES },
  });
  if (activeOrderExists) {
    throw createAdminError('Cannot delete a table with active orders.', 409);
  }

  await closeOpenSessionForTable({ cafeId: cafeObjectId, tableId: table._id, reason: 'table_deleted', user });
  await Table.deleteOne({ _id: table._id, cafeId: cafeObjectId });

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user,
    action: 'admin.table.deleted',
    event: `Deleted Table ${table.number}`,
    tableNumber: table.number,
  });

  return { deletedId: table._id.toString() };
}

export async function assignWaiterToTable({ cafeId, workspaceName, user, tableId, waiterId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const tableObjectId = toObjectId(tableId, 'tableId');

  const table = await Table.findOne({ _id: tableObjectId, cafeId: cafeObjectId });
  if (!table) {
    throw createAdminError('Table not found.', 404);
  }

  table.assignedWaiterId = await resolveAssignedWaiter(cafeObjectId, waiterId);
  await table.save();
  await table.populate('activeOrderId', '_id orderNumber status');
  await table.populate('assignedWaiterId', '_id name status');

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user,
    action: 'admin.table.waiter_assigned',
    event: `Updated waiter assignment for Table ${table.number}`,
    tableNumber: table.number,
  });

  emitTableStatusUpdated({ cafeId: cafeObjectId, table });

  return { table: formatAdminTable(table) };
}

// ─── QR CODE MANAGEMENT ───────────────────────────────────────────────────────

function formatQrSummary(table, cafeSlug) {
  const destinationPath =
    table.qrConfig?.destinationPath || `/customer/welcome?cafe=${cafeSlug}&table=${table.number}`;
  return {
    tableId: table._id.toString(),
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
    // True when the current QR can be shown again without rotating it.
    canShow: Boolean(table.qrTokenHash && table.qrTokenEncrypted && !table.qrConfig?.revokedAt),
  };
}

function buildCustomerQrUrl(cafeSlug, tableNumber, rawToken) {
  return `/customer/welcome?cafe=${cafeSlug}&table=${tableNumber}&token=${rawToken}`;
}

export async function listAdminQrCodes({ cafeId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const [cafe, tables] = await Promise.all([
    getCafeBasics(cafeObjectId),
    Table.find({ cafeId: cafeObjectId })
      .select('+qrTokenHash +qrTokenEncrypted')
      .sort({ number: 1 }),
  ]);

  return {
    qrCodes: tables.map((t) => formatQrSummary(t, cafe.slug)),
  };
}

/**
 * Returns the table's CURRENT QR link without rotating it, so printed QR codes keep
 * working. Tables whose token predates encrypted storage (or revoked tables) report
 * canShow=false and need one explicit regenerate.
 */
export async function getTableQrCode({ cafeId, tableId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const tableObjectId = toObjectId(tableId, 'tableId');

  const [cafe, table] = await Promise.all([
    getCafeBasics(cafeObjectId),
    Table.findOne({ _id: tableObjectId, cafeId: cafeObjectId }).select(
      '+qrTokenHash +qrTokenEncrypted'
    ),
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
    rawToken = decryptQrToken(table.qrTokenEncrypted, { cafeId: cafeObjectId, tableId: table._id });
  } catch {
    rawToken = null;
  }

  // Never hand out a link that would not pass public QR validation.
  if (!rawToken || Table.hashQrToken(rawToken) !== table.qrTokenHash) {
    return { qr: { ...qr, canShow: false }, qrToken: null, customerQrUrl: null };
  }

  return {
    qr,
    qrToken: rawToken,
    customerQrUrl: buildCustomerQrUrl(cafe.slug, table.number, rawToken),
  };
}

export async function regenerateTableQrCode({ cafeId, workspaceName, user, tableId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const tableObjectId = toObjectId(tableId, 'tableId');

  const [cafe, table] = await Promise.all([
    getCafeBasics(cafeObjectId),
    Table.findOne({ _id: tableObjectId, cafeId: cafeObjectId }),
  ]);

  if (!table) {
    throw createAdminError('Table not found.', 404);
  }

  // Reuses Table.regenerateQrToken() (crypto.randomBytes(24) + SHA-256 hash)
  const rawToken = table.regenerateQrToken();
  table.qrConfig.destinationPath = `/customer/welcome?cafe=${cafe.slug}&table=${table.number}`;
  await table.save();

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user,
    action: 'admin.qr.regenerated',
    event: `Regenerated QR code for Table ${table.number} (v${table.qrConfig.version})`,
    tableNumber: table.number,
  });

  const customerQrUrl = buildCustomerQrUrl(cafe.slug, table.number, rawToken);

  return {
    qr: formatQrSummary(table, cafe.slug),
    qrToken: rawToken,
    customerQrUrl,
  };
}

export async function revokeTableQrCode({ cafeId, workspaceName, user, tableId }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const tableObjectId = toObjectId(tableId, 'tableId');

  const [cafe, table] = await Promise.all([
    getCafeBasics(cafeObjectId),
    Table.findOne({ _id: tableObjectId, cafeId: cafeObjectId }),
  ]);

  if (!table) {
    throw createAdminError('Table not found.', 404);
  }

  // Reuses Table.revokeQrToken()
  table.revokeQrToken();
  await table.save();

  await recordAdminAudit({
    cafeId,
    workspaceName,
    user,
    action: 'admin.qr.revoked',
    event: `Revoked QR code for Table ${table.number}`,
    tableNumber: table.number,
  });

  return {
    qr: formatQrSummary(table, cafe.slug),
  };
}
