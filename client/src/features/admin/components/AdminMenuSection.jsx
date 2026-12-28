import { LIMITS, amountProblem } from '../../../utils/limits';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Plus, RefreshCw, Trash2, X } from 'lucide-react';
import MenuImage from '../../../shared/components/MenuImage.jsx';
import PageHeader from './PageHeader';
import {
  createAdminCategory,
  createAdminMenuItem,
  deleteAdminMenuItem,
  getAdminCategories,
  getAdminMenu,
  paiseToRupeesInput,
  rupeesToPaise,
  updateAdminMenuAvailability,
  updateAdminMenuItem,
} from '../../../services/adminService';
import { formatPaise } from '../../../utils/currency';
import { resolveMenuImage } from '../../../utils/menuImageResolver';
import DishPhotoPicker from './DishPhotoPicker';

/** '' = not tracked (unlimited); otherwise a whole number of portions left. */
function parseStockInput(raw) {
  const v = String(raw ?? '').trim();
  if (v === '') return { ok: true, value: null };
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > LIMITS.stockQuantity) return { ok: false };
  return { ok: true, value: n };
}

const IMAGE_PRESETS = [
  {
    label: 'No photo',
    value: '',
  },
  {
    label: 'Avocado toast',
    value: '/assets/images/dishes/avocado-toast.png',
  },
  {
    label: 'Iced oat latte',
    value: '/assets/images/dishes/iced-oat-latte.png',
  },
  {
    label: 'Harvest bowl',
    value: '/assets/images/dishes/harvest-bowl.png',
  },
];

function serializeAddOns(addOns) {
  return (addOns || []).map((a) => ({
    id: a.id || '',
    label: a.label || '',
    priceRupees: paiseToRupeesInput(a.pricePaise || 0),
  }));
}

function buildValidatedAddOns(draftAddOns) {
  const result = [];
  for (const row of draftAddOns || []) {
    const label = String(row.label || '').trim();
    if (!label) continue;
    const pricePaise = rupeesToPaise(row.priceRupees || '0');
    const problem = amountProblem(pricePaise, LIMITS.addOnPricePaise, `The price of "${label}"`);
    if (problem) throw new Error(problem);
    result.push({
      id: row.id || undefined,
      label,
      pricePaise,
    });
  }
  return result;
}

export default function AdminMenuSection({ realtimeTick = 0 }) {
  const [items, setItems] = useState([]);
  const [categories, setCategories] = useState([]);
  const [activeCategoryId, setActiveCategoryId] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [pendingItemId, setPendingItemId] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [editingItem, setEditingItem] = useState(null);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const [isQuickCatOpen, setIsQuickCatOpen] = useState(false);
  const [quickCatName, setQuickCatName] = useState('');
  const [isCreatingCat, setIsCreatingCat] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);

  const [newDraft, setNewDraft] = useState({
    name: '',
    priceRupees: '240.00',
    categoryId: '',
    availability: 'Available',
    description: '',
    imageUrl: IMAGE_PRESETS[0].value,
    isPopular: false,
    dietType: '',
    addOns: [],
    stockQuantity: '',
  });

  const loadData = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setIsLoading(true);
    }
    setError('');
    try {
      const [menuRes, cats] = await Promise.all([
        getAdminMenu({ limit: 100 }),
        getAdminCategories(),
      ]);
      setItems(menuRes.items);
      setCategories(cats);
      setNewDraft((prev) => ({
        ...prev,
        categoryId: prev.categoryId || cats[0]?.id || '',
      }));
    } catch (err) {
      setError(err?.message || 'Unable to load menu catalog.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (realtimeTick > 0) {
      loadData({ silent: true });
    }
  }, [realtimeTick, loadData]);

  const filterBadges = useMemo(() => {
    const countMap = new Map();
    for (const item of items) {
      const cid = item.categoryId || item.category?.id;
      countMap.set(cid, (countMap.get(cid) || 0) + 1);
    }
    return [
      { id: 'all', label: `All items ${items.length}` },
      ...categories.map((cat) => ({
        id: cat.id,
        label: `${cat.name} ${countMap.get(cat.id) ?? 0}`,
      })),
    ];
  }, [categories, items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      const matchesCat = activeCategoryId === 'all' || item.categoryId === activeCategoryId;
      if (!matchesCat) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.category?.name || '').toLowerCase().includes(q) ||
        item.availability.toLowerCase().includes(q)
      );
    });
  }, [activeCategoryId, items, searchQuery]);

  const handleToggleAvailability = async (item) => {
    const nextAvailability = item.availability === 'Available' ? 'Sold out' : 'Available';
    setPendingItemId(item.id);
    setActionError('');
    try {
      const updated = await updateAdminMenuAvailability(item.id, nextAvailability);
      if (updated) {
        setItems((prev) => prev.map((it) => (it.id === item.id ? updated : it)));
      }
    } catch (err) {
      setActionError(err?.message || 'Unable to update item availability.');
    } finally {
      setPendingItemId(null);
    }
  };

  const handleOpenEdit = (item) => {
    setActionError('');
    setEditingItem({
      id: item.id,
      name: item.name,
      categoryId: item.categoryId || categories[0]?.id || '',
      priceRupees: paiseToRupeesInput(item.pricePaise),
      availability: item.availability,
      description: item.description || '',
      imageUrl: item.imageUrl || '',
      isPopular: Boolean(item.isPopular),
      dietType: item.dietType || '',
      addOns: serializeAddOns(item.addOns),
      stockQuantity: item.stockQuantity === null || item.stockQuantity === undefined ? '' : String(item.stockQuantity),
    });
  };

  const handleSaveEdit = async (event) => {
    event.preventDefault();
    if (!editingItem || isSubmitting) return;
    setActionError('');

    const pricePaise = rupeesToPaise(editingItem.priceRupees);
    const priceProblem = amountProblem(pricePaise, LIMITS.menuPricePaise, 'The price');
    if (priceProblem) {
      setActionError(priceProblem);
      return;
    }
    const editStock = parseStockInput(editingItem.stockQuantity);
    if (!editStock.ok) {
      setActionError('Stock must be a whole number, or empty for unlimited.');
      return;
    }

    setIsSubmitting(true);
    try {
      const addOns = buildValidatedAddOns(editingItem.addOns);
      const updated = await updateAdminMenuItem(editingItem.id, {
        name: editingItem.name.trim(),
        categoryId: editingItem.categoryId,
        pricePaise,
        availability: editingItem.availability,
        description: editingItem.description.trim(),
        imageUrl: editingItem.imageUrl.trim(),
        isPopular: Boolean(editingItem.isPopular),
        dietType: editingItem.dietType || '',
        addOns,
        stockQuantity: editStock.value,
      });
      if (updated) {
        setItems((prev) => prev.map((it) => (it.id === editingItem.id ? updated : it)));
      }
      setEditingItem(null);
    } catch (err) {
      setActionError(err?.message || 'Unable to save menu item changes.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleQuickCreateCategory = async (targetSetter) => {
    const cleanName = quickCatName.trim();
    if (!cleanName || isCreatingCat) return;
    setIsCreatingCat(true);
    setActionError('');
    try {
      const created = await createAdminCategory({
        name: cleanName,
        visibility: 'Published',
      });
      if (created) {
        setCategories((prev) => [...prev, created]);
        targetSetter((prev) => (prev ? { ...prev, categoryId: created.id } : prev));
        setQuickCatName('');
        setIsQuickCatOpen(false);
      }
    } catch (err) {
      setActionError(err?.message || 'Unable to create category.');
    } finally {
      setIsCreatingCat(false);
    }
  };

  const handleAddItem = async (event) => {
    event.preventDefault();
    if (isSubmitting) return;
    setActionError('');

    const cleanName = newDraft.name.trim();
    if (!cleanName) return;

    const pricePaise = rupeesToPaise(newDraft.priceRupees);
    const priceProblem = amountProblem(pricePaise, LIMITS.menuPricePaise, 'The price');
    if (priceProblem) {
      setActionError(priceProblem);
      return;
    }

    if (!newDraft.categoryId) {
      setActionError('Please create or select a category first.');
      return;
    }
    const newStock = parseStockInput(newDraft.stockQuantity);
    if (!newStock.ok) {
      setActionError('Stock must be a whole number, or empty for unlimited.');
      return;
    }

    setIsSubmitting(true);
    try {
      const addOns = buildValidatedAddOns(newDraft.addOns);
      const created = await createAdminMenuItem({
        name: cleanName,
        categoryId: newDraft.categoryId,
        pricePaise,
        availability: newDraft.availability,
        description: newDraft.description.trim(),
        imageUrl: newDraft.imageUrl.trim(),
        isPopular: Boolean(newDraft.isPopular),
        dietType: newDraft.dietType || '',
        addOns,
        stockQuantity: newStock.value,
      });
      if (created) {
        setItems((prev) => [created, ...prev]);
      }
      setNewDraft({
        name: '',
        priceRupees: '240.00',
        categoryId: categories[0]?.id || '',
        availability: 'Available',
        description: '',
        imageUrl: IMAGE_PRESETS[0].value,
        isPopular: false,
        dietType: '',
        addOns: [],
        stockQuantity: '',
      });
      setIsAddOpen(false);
    } catch (err) {
      setActionError(err?.message || 'Unable to create menu item.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || isSubmitting) return;
    setIsSubmitting(true);
    setActionError('');
    try {
      await deleteAdminMenuItem(deleteTarget.id);
      setItems((prev) => prev.filter((it) => it.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (err) {
      setActionError(err?.message || 'Unable to delete menu item.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderDietSelect = (value, setter) => (

    <label className="flex flex-col gap-1">

      <span className="font-sans text-[12px] text-muted">Dietary mark (shown to guests)</span>

      <select

        value={value || ''}

        onChange={(e) => setter((prev) => ({ ...prev, dietType: e.target.value }))}

        className="bg-background rounded-md px-3 py-2 font-sans text-[13px] text-text focus:outline-none focus:ring-2 focus:ring-primary"

      >

        <option value="">Not specified</option>

        <option value="veg">Vegetarian</option>

        <option value="egg">Contains egg</option>

        <option value="non_veg">Non-vegetarian</option>

      </select>

    </label>

  );


  const renderAddOnsEditor = (addOnsList, setDraft) => (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="font-sans text-[12px] text-muted">Add-ons</span>
        <button
          type="button"
          onClick={() =>
            setDraft((prev) => ({
              ...prev,
              addOns: [...(prev.addOns || []), { id: '', label: '', priceRupees: '40.00' }],
            }))
          }
          className="inline-flex items-center gap-1 font-sans text-[12px] font-semibold text-primary hover:underline"
        >
          <Plus className="w-3.5 h-3.5" />
          Add add-on
        </button>
      </div>
      {(addOnsList || []).map((addon, idx) => (
        <div key={idx} className="grid grid-cols-[1fr_100px_auto] gap-2 items-center">
          <input
            type="text"
            value={addon.label}
            placeholder="e.g. Extra oat milk"
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                addOns: prev.addOns.map((a, i) =>
                  i === idx ? { ...a, label: e.target.value } : a
                ),
              }))
            }
            className="bg-background rounded-md px-2.5 py-1.5 font-sans text-[13px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <input
            type="number"
            step="0.01"
            min="0"
            value={addon.priceRupees}
            placeholder="₹"
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                addOns: prev.addOns.map((a, i) =>
                  i === idx ? { ...a, priceRupees: e.target.value } : a
                ),
              }))
            }
            className="bg-background rounded-md px-2.5 py-1.5 font-sans text-[13px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <button
            type="button"
            aria-label="Remove add-on"
            onClick={() =>
              setDraft((prev) => ({
                ...prev,
                addOns: prev.addOns.filter((_, i) => i !== idx),
              }))
            }
            className="p-1.5 rounded-sm bg-background text-muted hover:text-danger"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );

  return (
    <>
      <PageHeader
        title="Menu"
        subtitle="A menu that’s as thoughtful as your food."
        actionLabel="Add menu item"
        feedbackLabel={null}
        onAction={() => {
          setActionError('');
          setIsAddOpen(true);
        }}
      />

      <div className="w-full flex flex-wrap items-center gap-2 sm:gap-3">
        {filterBadges.map((badge) => {
          const isActive = badge.id === activeCategoryId;
          return (
            <motion.button
              key={badge.id}
              type="button"
              onClick={() => setActiveCategoryId(badge.id)}
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.96 }}
              transition={{ duration: 0.14 }}
              aria-pressed={isActive}
              className={`px-3 py-1 rounded-sm font-sans font-normal text-[12px] leading-[18px] whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                isActive ? 'bg-secondary text-primary' : 'bg-warning text-text'
              }`}
            >
              {badge.label}
            </motion.button>
          );
        })}

        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search menu items…"
          aria-label="Search menu items"
          className="bg-transparent px-2 py-1 font-sans font-normal text-[12px] leading-[18px] text-text placeholder:text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm min-w-[160px]"
        />
      </div>

      {(error || actionError) && (
        <div
          role="alert"
          className="w-full bg-danger/10 border border-danger/30 text-danger rounded-md px-4 py-3 flex items-center justify-between gap-3 font-sans text-[13px]"
        >
          <span>{error || actionError}</span>
          {error && (
            <button
              type="button"
              onClick={() => loadData({ silent: false })}
              className="inline-flex items-center gap-1.5 font-semibold underline"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {[0, 1, 2].map((i) => (
            <div key={i} className="bg-surface rounded-lg p-4 h-[260px] animate-pulse" />
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="w-full bg-surface rounded-lg p-8 text-center">
          <p className="font-heading font-semibold text-[16px] leading-[24px] text-text">
            No matching menu items
          </p>
          <p className="font-sans text-[13px] text-muted mt-1">
            Try clearing your search, switching categories, or adding a new dish.
          </p>
        </div>
      ) : (
        <section
          aria-label="Menu items"
          className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6"
        >
          {filteredItems.map((item, index) => {
            const isAvailable = item.availability === 'Available';
            const isBusy = pendingItemId === item.id;
            return (
              <motion.article
                key={item.id}
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: Math.min(index, 8) * 0.03 }}
                className="bg-surface rounded-lg p-4 flex flex-col gap-3"
              >
                <div className="relative">
                  <MenuImage
                    src={resolveMenuImage(item.imageUrl)}
                    alt={item.name}
                    className="w-full h-[144px] rounded-md object-cover block"
                  />
                  {item.stockQuantity !== null && item.stockQuantity !== undefined && (
                    <span
                      className={`absolute left-2 top-2 px-2 py-0.5 rounded-sm font-sans font-semibold text-[11px] ${
                        item.stockQuantity === 0
                          ? 'bg-danger text-surface'
                          : item.stockQuantity <= 5
                            ? 'bg-warning text-danger'
                            : 'bg-surface/90 text-primary'
                      }`}
                    >
                      {item.stockQuantity === 0 ? 'Out of stock' : `${item.stockQuantity} left`}
                    </span>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                      {item.name}
                    </h2>
                    {item.isPopular && (
                      <span className="px-2 py-0.5 rounded-sm bg-warning text-text font-sans text-[11px] shrink-0">
                        Popular
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="font-sans font-normal text-[14px] leading-[20px] text-text">
                      {formatPaise(item.pricePaise)}
                    </span>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleToggleAvailability(item)}
                      title="Click to toggle availability"
                      className={`px-2.5 py-0.5 rounded-sm font-sans font-normal text-[12px] leading-[18px] whitespace-nowrap transition-opacity disabled:opacity-50 ${
                        isAvailable
                          ? 'bg-secondary text-primary'
                          : 'bg-[#F9EAE8] text-danger'
                      }`}
                    >
                      {isBusy ? 'Updating...' : item.availability}
                    </button>
                  </div>
                  {!isAvailable && item.soldOutReason && (
                    <span className="font-sans text-[11px] text-danger">{item.soldOutReason}</span>
                  )}

                  {item.category?.name && (
                    <span className="font-sans text-[12px] text-muted">
                      {item.category.name}
                      {item.addOns?.length > 0 ? ` · ${item.addOns.length} add-on(s)` : ''}
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between pt-1 mt-auto">
                  <button
                    type="button"
                    onClick={() => handleOpenEdit(item)}
                    className="px-2.5 py-1.5 -ml-2.5 rounded-sm font-sans font-semibold text-[13px] leading-[18px] text-text hover:bg-background hover:text-primary transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    Edit item
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActionError('');
                      setDeleteTarget(item);
                    }}
                    aria-label={`Delete ${item.name}`}
                    className="px-2 py-1.5 rounded-sm font-sans text-[12px] text-muted hover:text-danger hover:bg-background transition-colors"
                  >
                    Delete
                  </button>
                </div>
              </motion.article>
            );
          })}
        </section>
      )}

      <AnimatePresence>
        {editingItem && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label={`Edit ${editingItem.name}`}
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setEditingItem(null)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.form
              onSubmit={handleSaveEdit}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[460px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-heading font-bold text-[20px] leading-[28px] text-text">
                  Edit menu item
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  aria-label="Close edit modal"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Item name</span>
                <input
                  type="text"
                  required
                  value={editingItem.name}
                  onChange={(e) =>
                    setEditingItem((prev) => ({ ...prev, name: e.target.value }))
                  }
                  className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Price (₹)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={editingItem.priceRupees}
                    onChange={(e) =>
                      setEditingItem((prev) => ({ ...prev, priceRupees: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Availability</span>
                  <select
                    value={editingItem.availability}
                    onChange={(e) =>
                      setEditingItem((prev) => ({ ...prev, availability: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    <option value="Available">Available</option>
                    <option value="Sold out">Sold out</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-sans text-[12px] text-muted">Category</span>
                    <button
                      type="button"
                      onClick={() => setIsQuickCatOpen((v) => !v)}
                      className="font-sans text-[11px] font-semibold text-primary hover:underline"
                    >
                      + New category
                    </button>
                  </div>
                  <select
                    required
                    value={editingItem.categoryId}
                    onChange={(e) =>
                      setEditingItem((prev) => ({ ...prev, categoryId: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    {categories.length === 0 && (
                      <option value="" disabled>
                        No categories yet
                      </option>
                    )}
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Portions in stock</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    value={editingItem.stockQuantity}
                    onChange={(e) => setEditingItem((prev) => ({ ...prev, stockQuantity: e.target.value }))}
                    placeholder="Unlimited"
                    className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
              </div>

              <DishPhotoPicker
                value={editingItem.imageUrl}
                onChange={(url) => setEditingItem((prev) => ({ ...prev, imageUrl: url }))}
                presets={IMAGE_PRESETS}
                disabled={isSubmitting}
                onBusyChange={setIsUploadingPhoto}
              />

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Description</span>
                <textarea
                  rows={2}
                  value={editingItem.description}
                  onChange={(e) =>
                    setEditingItem((prev) => ({ ...prev, description: e.target.value }))
                  }
                  className="bg-background rounded-md px-3 py-2 font-sans text-[13px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </label>

              <label className="inline-flex items-center gap-2 font-sans text-[13px] text-text">
                <input
                  type="checkbox"
                  checked={Boolean(editingItem.isPopular)}
                  onChange={(e) =>
                    setEditingItem((prev) => ({ ...prev, isPopular: e.target.checked }))
                  }
                  className="accent-primary"
                />
                Mark as popular dish
              </label>

              {renderDietSelect(editingItem.dietType, setEditingItem)}

              {renderAddOnsEditor(editingItem.addOns, setEditingItem)}

              {(isQuickCatOpen || categories.length === 0) && (
                <div className="bg-secondary/60 rounded-md p-3 flex flex-col gap-2">
                  <span className="font-sans font-semibold text-[12px] text-primary">
                    Quick create category
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={quickCatName}
                      onChange={(e) => setQuickCatName(e.target.value)}
                      placeholder="e.g. Pizza & sides"
                      className="flex-1 bg-surface rounded-md px-3 py-1.5 font-sans text-[13px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                    <button
                      type="button"
                      disabled={isCreatingCat || !quickCatName.trim()}
                      onClick={() => handleQuickCreateCategory(setEditingItem)}
                      className="px-3 py-1.5 rounded-md bg-primary text-surface font-sans font-semibold text-[12px] disabled:opacity-50"
                    >
                      {isCreatingCat ? 'Creating...' : 'Create'}
                    </button>
                  </div>
                </div>
              )}

              {actionError && (
                <p role="alert" className="font-sans text-[12px] text-danger">
                  {actionError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  className="px-4 py-2.5 rounded-md bg-background font-sans font-semibold text-[14px] text-text"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || isUploadingPhoto}
                  className="px-5 py-2.5 rounded-md bg-primary font-sans font-semibold text-[14px] text-surface disabled:opacity-50"
                >
                  {isSubmitting ? 'Saving...' : 'Save changes'}
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isAddOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label="Add menu item"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsAddOpen(false)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.form
              onSubmit={handleAddItem}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[460px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-heading font-bold text-[20px] leading-[28px] text-text">
                  Add menu item
                </h3>
                <button
                  type="button"
                  onClick={() => setIsAddOpen(false)}
                  aria-label="Close add modal"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Item name</span>
                <input
                  type="text"
                  required
                  placeholder="e.g. Matcha oat latte"
                  value={newDraft.name}
                  onChange={(e) =>
                    setNewDraft((prev) => ({ ...prev, name: e.target.value }))
                  }
                  className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Price (₹)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={newDraft.priceRupees}
                    onChange={(e) =>
                      setNewDraft((prev) => ({ ...prev, priceRupees: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-sans text-[12px] text-muted">Category</span>
                    <button
                      type="button"
                      onClick={() => setIsQuickCatOpen((v) => !v)}
                      className="font-sans text-[11px] font-semibold text-primary hover:underline"
                    >
                      + New category
                    </button>
                  </div>
                  <select
                    required
                    value={newDraft.categoryId}
                    onChange={(e) =>
                      setNewDraft((prev) => ({ ...prev, categoryId: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    {categories.length === 0 ? (
                      <option value="" disabled>
                        No categories yet — create one below
                      </option>
                    ) : (
                      !newDraft.categoryId && (
                        <option value="" disabled>
                          Select a category...
                        </option>
                      )
                    )}
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Availability</span>
                  <select
                    value={newDraft.availability}
                    onChange={(e) =>
                      setNewDraft((prev) => ({ ...prev, availability: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    <option value="Available">Available</option>
                    <option value="Sold out">Sold out</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Portions in stock</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    value={newDraft.stockQuantity}
                    onChange={(e) => setNewDraft((prev) => ({ ...prev, stockQuantity: e.target.value }))}
                    placeholder="Unlimited"
                    className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
              </div>

              <DishPhotoPicker
                value={newDraft.imageUrl}
                onChange={(url) => setNewDraft((prev) => ({ ...prev, imageUrl: url }))}
                presets={IMAGE_PRESETS}
                disabled={isSubmitting}
                onBusyChange={setIsUploadingPhoto}
              />

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Description</span>
                <textarea
                  rows={2}
                  value={newDraft.description}
                  onChange={(e) =>
                    setNewDraft((prev) => ({ ...prev, description: e.target.value }))
                  }
                  className="bg-background rounded-md px-3 py-2 font-sans text-[13px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </label>

              {renderDietSelect(newDraft.dietType, setNewDraft)}

              {renderAddOnsEditor(newDraft.addOns, setNewDraft)}

              {(isQuickCatOpen || categories.length === 0) && (
                <div className="bg-secondary/60 rounded-md p-3 flex flex-col gap-2">
                  <span className="font-sans font-semibold text-[12px] text-primary">
                    {categories.length === 0
                      ? 'Create your first menu category to add items'
                      : 'Quick create category'}
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={quickCatName}
                      onChange={(e) => setQuickCatName(e.target.value)}
                      placeholder="e.g. Pizza & sides"
                      className="flex-1 bg-surface rounded-md px-3 py-1.5 font-sans text-[13px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                    <button
                      type="button"
                      disabled={isCreatingCat || !quickCatName.trim()}
                      onClick={() => handleQuickCreateCategory(setNewDraft)}
                      className="px-3 py-1.5 rounded-md bg-primary text-surface font-sans font-semibold text-[12px] disabled:opacity-50"
                    >
                      {isCreatingCat ? 'Creating...' : 'Create'}
                    </button>
                  </div>
                </div>
              )}

              {actionError && (
                <p role="alert" className="font-sans text-[12px] text-danger">
                  {actionError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddOpen(false)}
                  className="px-4 py-2.5 rounded-md bg-background font-sans font-semibold text-[14px] text-text"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || isUploadingPhoto}
                  className="px-5 py-2.5 rounded-md bg-primary font-sans font-semibold text-[14px] text-surface disabled:opacity-50"
                >
                  {isSubmitting ? 'Adding...' : 'Add item'}
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {deleteTarget && (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label={`Delete ${deleteTarget.name}`}
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setDeleteTarget(null)}
              className="fixed inset-0 bg-text/50 backdrop-blur-[1px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[380px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <h3 className="font-heading font-bold text-[18px] text-text">
                Delete &ldquo;{deleteTarget.name}&rdquo;?
              </h3>
              <p className="font-sans text-[13px] text-muted">
                This removes the item from your active cafe menu. Historical orders keep their
                immutable price and name snapshots.
              </p>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="px-4 py-2 rounded-md bg-background font-sans font-semibold text-[13px] text-text"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleConfirmDelete}
                  className="px-4 py-2 rounded-md bg-danger font-sans font-semibold text-[13px] text-surface disabled:opacity-50"
                >
                  {isSubmitting ? 'Deleting...' : 'Delete item'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
