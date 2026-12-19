import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDown, ArrowUp, RefreshCw, Trash2, X } from 'lucide-react';
import PageHeader from './PageHeader';
import {
  createAdminCategory,
  deleteAdminCategory,
  getAdminCategories,
  reorderAdminCategories,
  updateAdminCategory,
} from '../../../services/adminService';

function formatOrder(index) {
  return String(index + 1).padStart(2, '0');
}

export default function AdminCategoriesSection({ realtimeTick = 0 }) {
  const navigate = useNavigate();
  const [categories, setCategories] = useState([]);
  const [draggedId, setDraggedId] = useState(null);
  const [updatedLabel, setUpdatedLabel] = useState('Synced');

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [editingCat, setEditingCat] = useState(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const [newName, setNewName] = useState('');
  const [newVisibility, setNewVisibility] = useState('Published');

  const loadCategories = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setIsLoading(true);
    }
    setError('');
    try {
      const list = await getAdminCategories();
      setCategories(list);
      setUpdatedLabel('Synced with backend');
    } catch (err) {
      setError(err?.message || 'Unable to load categories.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  useEffect(() => {
    if (realtimeTick > 0) {
      loadCategories({ silent: true });
    }
  }, [realtimeTick, loadCategories]);

  const persistReorder = async (nextList, previousList) => {
    setCategories(nextList);
    setActionError('');
    try {
      const updated = await reorderAdminCategories(nextList.map((c) => c.id));
      if (updated?.length) {
        setCategories(updated);
      }
      setUpdatedLabel('Order saved just now');
    } catch (err) {
      setCategories(previousList);
      setActionError(err?.message || 'Unable to save category order.');
    }
  };

  const reorderByIds = (sourceId, targetId) => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const fromIdx = categories.findIndex((c) => c.id === sourceId);
    const toIdx = categories.findIndex((c) => c.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const next = [...categories];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    persistReorder(next, categories);
  };

  const moveByOffset = (idx, delta) => {
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= categories.length) return;
    const next = [...categories];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    persistReorder(next, categories);
  };

  const handleSaveEdit = async (event) => {
    event.preventDefault();
    if (!editingCat || isSubmitting) return;
    setIsSubmitting(true);
    setActionError('');
    try {
      const updated = await updateAdminCategory(editingCat.id, {
        name: editingCat.name.trim(),
        visibility: editingCat.visibility,
      });
      if (updated) {
        setCategories((prev) =>
          prev.map((c) => (c.id === editingCat.id ? { ...c, ...updated } : c))
        );
      }
      setUpdatedLabel('Updated just now');
      setEditingCat(null);
    } catch (err) {
      setActionError(err?.message || 'Unable to update category.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreateCategory = async (event) => {
    event.preventDefault();
    const clean = newName.trim();
    if (!clean || isSubmitting) return;
    setIsSubmitting(true);
    setActionError('');
    try {
      const created = await createAdminCategory({
        name: clean,
        visibility: newVisibility,
      });
      if (created) {
        setCategories((prev) => [...prev, created]);
      }
      setUpdatedLabel('Updated just now');
      setNewName('');
      setNewVisibility('Published');
      setIsCreateOpen(false);
    } catch (err) {
      setActionError(err?.message || 'Unable to create category.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || isSubmitting) return;
    setIsSubmitting(true);
    setActionError('');
    try {
      await deleteAdminCategory(deleteTarget.id);
      setCategories((prev) => prev.filter((c) => c.id !== deleteTarget.id));
      setDeleteTarget(null);
      setEditingCat(null);
      setUpdatedLabel('Category removed');
    } catch (err) {
      setActionError(err?.message || 'Unable to delete category.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const emptyCategory = categories.find((c) => (c.itemsCount || 0) === 0);

  return (
    <>
      <PageHeader
        title="Categories"
        subtitle="Keep your menu easy to explore, one collection at a time."
        actionLabel="Create category"
        feedbackLabel={null}
        onAction={() => {
          setActionError('');
          setIsCreateOpen(true);
        }}
      />

      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        aria-label="Category organization tip"
        className="w-full bg-secondary rounded-lg p-5 flex flex-col gap-1"
      >
        <h2 className="font-heading font-semibold text-[15px] leading-[22px] text-primary">
          A well-organized menu makes ordering effortless.
        </h2>
        <p className="font-sans font-normal text-[12px] leading-[18px] text-primary/80">
          Drag categories or use the arrows to set the order your guests see. Hidden categories
          won’t appear on the live menu.
        </p>
      </motion.section>

      {(error || actionError) && (
        <div
          role="alert"
          className="w-full bg-danger/10 border border-danger/30 text-danger rounded-md px-4 py-3 flex items-center justify-between gap-3 font-sans text-[13px]"
        >
          <span>{error || actionError}</span>
          {error && (
            <button
              type="button"
              onClick={() => loadCategories({ silent: false })}
              className="inline-flex items-center gap-1.5 font-semibold underline"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          )}
        </div>
      )}

      <motion.section
        aria-label="Menu categories"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.04 }}
        className="w-full bg-surface rounded-lg overflow-hidden"
      >
        <div className="w-full p-5 flex items-start justify-between gap-4">
          <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
            Menu categories
          </h2>
          <span className="font-sans font-normal text-[12px] leading-[18px] text-muted whitespace-nowrap">
            {updatedLabel}
          </span>
        </div>

        <div className="w-full overflow-x-auto">
          <div className="min-w-[660px]">
            <div className="bg-background p-3 grid grid-cols-5 gap-4">
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Display order
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Category
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Items
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Visibility
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Action
              </span>
            </div>

            {isLoading ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                Loading categories...
              </div>
            ) : categories.length === 0 ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                No categories created yet.
              </div>
            ) : (
              categories.map((cat, idx) => (
                <div
                  key={cat.id}
                  draggable
                  onDragStart={() => setDraggedId(cat.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    reorderByIds(draggedId, cat.id);
                    setDraggedId(null);
                  }}
                  onDragEnd={() => setDraggedId(null)}
                  className={`p-4 grid grid-cols-5 gap-4 items-center border-b border-border last:border-b-0 font-sans font-normal text-[14px] leading-[22px] text-text cursor-grab active:cursor-grabbing transition-colors ${
                    draggedId === cat.id ? 'bg-secondary/40' : 'hover:bg-background/40'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span>{formatOrder(idx)}</span>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveByOffset(idx, -1)}
                      aria-label={`Move ${cat.name} up`}
                      className="p-1 rounded-sm hover:bg-background disabled:opacity-30"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === categories.length - 1}
                      onClick={() => moveByOffset(idx, 1)}
                      aria-label={`Move ${cat.name} down`}
                      className="p-1 rounded-sm hover:bg-background disabled:opacity-30"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <span>{cat.name}</span>
                  <span>
                    {cat.itemsCount ?? 0} {(cat.itemsCount ?? 0) === 1 ? 'item' : 'items'}
                  </span>
                  <span>{cat.visibility}</span>
                  <div className="flex items-center gap-3">
                    {(cat.itemsCount ?? 0) === 0 ? (
                      <button
                        type="button"
                        onClick={() => navigate('/admin/menu')}
                        className="font-sans font-normal text-[14px] leading-[22px] text-text hover:text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                      >
                        Add items
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => {
                        setActionError('');
                        setEditingCat({ ...cat });
                      }}
                      className="font-sans font-normal text-[14px] leading-[22px] text-text hover:text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                    >
                      Edit category
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </motion.section>

      {emptyCategory && (
        <section
          aria-label="Empty collection prompt"
          className="w-full bg-surface rounded-lg p-5 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex flex-col gap-0.5">
            <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
              Add items to {emptyCategory.name}?
            </h2>
            <p className="font-sans font-normal text-[13px] leading-[20px] text-muted">
              This collection currently has no menu items. Head to Menu to add your first dish.
            </p>
          </div>

          <button
            type="button"
            onClick={() => navigate('/admin/menu')}
            className="font-sans font-semibold text-[13px] leading-[18px] text-text hover:text-primary px-3 py-2 rounded-sm hover:bg-background transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Add items
          </button>
        </section>
      )}

      <AnimatePresence>
        {editingCat && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label={`Edit ${editingCat.name}`}
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setEditingCat(null)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.form
              onSubmit={handleSaveEdit}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[400px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-heading font-bold text-[20px] leading-[28px] text-text">
                  Edit category
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingCat(null)}
                  aria-label="Close edit category modal"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Category name</span>
                <input
                  type="text"
                  required
                  value={editingCat.name}
                  onChange={(e) =>
                    setEditingCat((prev) => ({ ...prev, name: e.target.value }))
                  }
                  className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Visibility</span>
                <select
                  value={editingCat.visibility}
                  onChange={(e) =>
                    setEditingCat((prev) => ({ ...prev, visibility: e.target.value }))
                  }
                  className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="Published">Published</option>
                  <option value="Hidden">Hidden</option>
                </select>
              </label>

              <div className="flex items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(editingCat)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-danger hover:bg-danger/10 font-sans font-semibold text-[13px]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingCat(null)}
                    className="px-4 py-2.5 rounded-md bg-background font-sans font-semibold text-[14px] text-text"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="px-5 py-2.5 rounded-md bg-primary font-sans font-semibold text-[14px] text-surface disabled:opacity-50"
                  >
                    {isSubmitting ? 'Saving...' : 'Save changes'}
                  </button>
                </div>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isCreateOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label="Create category"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsCreateOpen(false)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.form
              onSubmit={handleCreateCategory}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[400px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-heading font-bold text-[20px] leading-[28px] text-text">
                  Create category
                </h3>
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  aria-label="Close create category modal"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Category name</span>
                <input
                  type="text"
                  required
                  placeholder="e.g. Pastries & sweets"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Visibility</span>
                <select
                  value={newVisibility}
                  onChange={(e) => setNewVisibility(e.target.value)}
                  className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="Published">Published</option>
                  <option value="Hidden">Hidden</option>
                </select>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  className="px-4 py-2.5 rounded-md bg-background font-sans font-semibold text-[14px] text-text"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2.5 rounded-md bg-primary font-sans font-semibold text-[14px] text-surface disabled:opacity-50"
                >
                  {isSubmitting ? 'Creating...' : 'Create category'}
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
                Categories containing active menu items cannot be deleted until their items are
                reassigned or removed.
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
                  {isSubmitting ? 'Deleting...' : 'Delete category'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
