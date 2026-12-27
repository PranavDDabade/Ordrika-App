import { prisma } from '../config/db.js';

export function formatMenuItem(item, categoryMap) {
  const cat = categoryMap.get(String(item.categoryId));
  return {
    id: String(item.id || item._id),
    slug: item.slug,
    categoryId: String(item.categoryId),
    categorySlug: cat?.slug || '',
    categoryName: cat?.name || '',
    name: item.name,
    description: item.description || '',
    fullDescription: item.fullDescription || item.description || '',
    pricePaise: item.pricePaise,
    imageUrl: item.imageUrl || '',
    availability: item.availability,
    lowStock:
      Number.isInteger(item.stockQuantity) && item.stockQuantity > 0 && item.stockQuantity <= 5
        ? item.stockQuantity
        : null,
    isPopular: Boolean(item.isPopular),
    dietType: item.dietType || '',
    badges: (item.badges || []).map((b) => ({ label: b.label, tone: b.tone })),
    addOns: (item.addOns || []).map((a) => ({
      id: a.id,
      label: a.label,
      pricePaise: a.pricePaise,
    })),
  };
}

/** The menu that can be ordered from: published categories and the items in them. */
export async function getPublishedMenu(cafeId) {
  const [categories, allItems] = await Promise.all([
    prisma.category.findMany({
      where: { cafeId: String(cafeId), visibility: 'Published' },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    }),
    prisma.menuItem.findMany({
      where: { cafeId: String(cafeId) },
      orderBy: [{ isPopular: 'desc' }, { name: 'asc' }],
    }),
  ]);
  const categoryMap = new Map(categories.map((c) => [String(c.id), c]));
  return {
    categories: categories.map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      displayOrder: c.displayOrder,
    })),
    items: allItems
      .filter((item) => categoryMap.has(String(item.categoryId)))
      .map((item) => formatMenuItem(item, categoryMap)),
  };
}

/** The same menu for staff taking an order, with the tax rate for showing a total. */
export async function getStaffMenu({ cafeId }) {
  const [menu, cafe] = await Promise.all([
    getPublishedMenu(cafeId),
    prisma.cafe.findUnique({ where: { id: String(cafeId) }, select: { taxRateBps: true } }),
  ]);
  return { ...menu, taxRateBps: Number.isInteger(cafe?.taxRateBps) ? cafe.taxRateBps : 0 };
}
