import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { QrCode, RefreshCw, Trash2, Users, X } from 'lucide-react';
import TableSessionSheet from '../../waiter/components/TableSessionSheet.jsx';
import PageHeader from './PageHeader';
import TableQrModal from './TableQrModal';
import {
  assignTableWaiter,
  createAdminTable,
  deleteAdminTable,
  getAdminStaff,
  getAdminTables,
  updateAdminTable,
} from '../../../services/adminService';

const PAGE_SIZE = 12;

export default function AdminTablesSection({ realtimeTick = 0 }) {
  const navigate = useNavigate();
  const [tables, setTables] = useState([]);
  const [waiters, setWaiters] = useState([]);
  const [statusFilter, setStatusFilter] = useState('All');
  const [areaFilter, setAreaFilter] = useState('All');
  const [currentPage, setCurrentPage] = useState(1);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [selectedTable, setSelectedTable] = useState(null);
  const [qrTable, setQrTable] = useState(null);
  const [sessionTable, setSessionTable] = useState(null);
  const closeQrModal = useCallback(() => setQrTable(null), []);
  const [editDraft, setEditDraft] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [isAddOpen, setIsAddOpen] = useState(false);

  const [newNumber, setNewNumber] = useState('');
  const [newSeats, setNewSeats] = useState('4');
  const [newArea, setNewArea] = useState('Main floor');

  const loadData = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setIsLoading(true);
    }
    setError('');
    try {
      const [tablesRes, staffRes] = await Promise.all([
        getAdminTables({ limit: 100 }),
        getAdminStaff().catch(() => ({ staff: [] })),
      ]);
      setTables(tablesRes.tables);
      setWaiters(
        (staffRes.staff || []).filter(
          (m) => m.role === 'waiter' && ['Active', 'On shift', 'Off shift'].includes(m.status)
        )
      );
    } catch (err) {
      setError(err?.message || 'Unable to load floor tables.');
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

  const counts = useMemo(() => {
    const occupied = tables.filter((t) => t.status === 'Occupied').length;
    const available = tables.filter((t) => t.status === 'Available').length;
    return {
      all: tables.length,
      occupied,
      available,
    };
  }, [tables]);

  const filteredTables = useMemo(() => {
    return tables.filter((t) => {
      if (statusFilter !== 'All' && t.status !== statusFilter) return false;
      if (areaFilter !== 'All' && t.area !== areaFilter) return false;
      return true;
    });
  }, [areaFilter, statusFilter, tables]);

  const totalPages = Math.max(1, Math.ceil(filteredTables.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const pagedTables = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredTables.slice(start, start + PAGE_SIZE);
  }, [filteredTables, safePage]);

  const openManageTable = (table) => {
    setActionError('');
    setSelectedTable(table);
    setEditDraft({
      id: table.id,
      number: table.number,
      seats: String(table.seats),
      area: table.area,
      waiterId: table.assignedWaiter?.id || '',
    });
  };

  const handleSaveTable = async (event) => {
    event.preventDefault();
    if (!editDraft || isSubmitting) return;
    setIsSubmitting(true);
    setActionError('');
    try {
      const updated = await updateAdminTable(editDraft.id, {
        number: editDraft.number.trim(),
        seats: Math.max(1, Number(editDraft.seats) || 2),
        area: editDraft.area,
      });

      const currentWaiterId = selectedTable?.assignedWaiter?.id || '';
      let finalTable = updated;
      if (editDraft.waiterId !== currentWaiterId) {
        finalTable = await assignTableWaiter(editDraft.id, editDraft.waiterId || null);
      }

      if (finalTable) {
        setTables((prev) =>
          prev.map((t) => (t.id === editDraft.id ? finalTable : t))
        );
      }
      setSelectedTable(null);
      setEditDraft(null);
    } catch (err) {
      setActionError(err?.message || 'Unable to update table.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddTable = async (event) => {
    event.preventDefault();
    const rawNum = newNumber.trim();
    if (!rawNum || isSubmitting) return;
    setIsSubmitting(true);
    setActionError('');
    try {
      const created = await createAdminTable({
        number: rawNum,
        seats: Math.max(1, Number(newSeats) || 2),
        area: newArea,
      });
      if (created) {
        setTables((prev) =>
          [...prev, created].sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }))
        );
      }
      setNewNumber('');
      setNewSeats('4');
      setIsAddOpen(false);
    } catch (err) {
      setActionError(err?.message || 'Unable to create table.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || isSubmitting) return;
    setIsSubmitting(true);
    setActionError('');
    try {
      await deleteAdminTable(deleteTarget.id);
      setTables((prev) => prev.filter((t) => t.id !== deleteTarget.id));
      setDeleteTarget(null);
      setSelectedTable(null);
      setEditDraft(null);
    } catch (err) {
      setActionError(err?.message || 'Unable to delete table.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const activeAreaLabel = areaFilter === 'All' ? 'All areas' : areaFilter;

  return (
    <>
      <PageHeader
        title="Tables"
        subtitle="A real-time view of your floor, without the extra steps."
        actionLabel="Add table"
        feedbackLabel={null}
        onAction={() => {
          setActionError('');
          setIsAddOpen(true);
        }}
      />

      <div className="w-full flex flex-wrap items-center gap-2 sm:gap-3">
        <motion.button
          type="button"
          onClick={() => {
            setStatusFilter('All');
            setCurrentPage(1);
          }}
          whileHover={{ scale: 1.03 }}
          whileTap={{ scale: 0.96 }}
          transition={{ duration: 0.14 }}
          aria-pressed={statusFilter === 'All'}
          className={`px-3 py-1 rounded-sm font-sans font-normal text-[12px] leading-[18px] whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
            statusFilter === 'All' ? 'bg-secondary text-primary' : 'bg-warning text-text'
          }`}
        >
          All tables {counts.all}
        </motion.button>

        <motion.button
          type="button"
          onClick={() => {
            setStatusFilter((prev) => (prev === 'Occupied' ? 'All' : 'Occupied'));
            setCurrentPage(1);
          }}
          whileHover={{ scale: 1.03 }}
          whileTap={{ scale: 0.96 }}
          transition={{ duration: 0.14 }}
          aria-pressed={statusFilter === 'Occupied'}
          className={`px-3 py-1 rounded-sm font-sans font-normal text-[12px] leading-[18px] whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
            statusFilter === 'Occupied' ? 'bg-secondary text-primary' : 'bg-warning text-text'
          }`}
        >
          Occupied {counts.occupied}
        </motion.button>

        <motion.button
          type="button"
          onClick={() => {
            setStatusFilter((prev) => (prev === 'Available' ? 'All' : 'Available'));
            setCurrentPage(1);
          }}
          whileHover={{ scale: 1.03 }}
          whileTap={{ scale: 0.96 }}
          transition={{ duration: 0.14 }}
          aria-pressed={statusFilter === 'Available'}
          className="px-3 py-1 rounded-sm bg-secondary text-primary font-sans font-normal text-[12px] leading-[18px] whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Available {counts.available}
        </motion.button>

        <div className="flex items-center gap-2 pl-1 font-sans text-[12px] leading-[18px]">
          <button
            type="button"
            onClick={() => {
              setAreaFilter((prev) => (prev === 'Main floor' ? 'All' : 'Main floor'));
              setCurrentPage(1);
            }}
            className={`transition-colors ${
              areaFilter === 'Main floor' || areaFilter === 'All'
                ? 'text-text font-semibold'
                : 'text-muted hover:text-text'
            }`}
          >
            Main floor
          </button>
          <span className="text-muted" aria-hidden="true">
            /
          </span>
          <button
            type="button"
            onClick={() => {
              setAreaFilter((prev) => (prev === 'Patio' ? 'All' : 'Patio'));
              setCurrentPage(1);
            }}
            className={`transition-colors ${
              areaFilter === 'Patio'
                ? 'text-text font-semibold'
                : 'text-muted hover:text-text'
            }`}
          >
            Patio
          </button>
        </div>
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
        <div className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-surface rounded-lg p-5 h-[160px] animate-pulse" />
          ))}
        </div>
      ) : pagedTables.length === 0 ? (
        <div className="w-full bg-surface rounded-lg p-8 text-center font-sans text-[14px] text-muted">
          No tables match the current filter.
        </div>
      ) : (
        <section
          aria-label="Floor tables grid"
          className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
        >
          {pagedTables.map((table, index) => {
            const isAvailable = table.status === 'Available';
            const waiterLabel = table.assignedWaiter?.name
              ? `Waiter: ${table.assignedWaiter.name}`
              : null;
            const detailText = isAvailable
              ? waiterLabel || 'Ready for guests'
              : table.activeOrderNumber
                ? `Order #${table.activeOrderNumber}${waiterLabel ? ` · ${waiterLabel}` : ''}`
                : waiterLabel || 'Occupied';

            return (
              <motion.article
                key={table.id}
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18, delay: Math.min(index, 8) * 0.02 }}
                className={`rounded-lg p-5 flex flex-col items-start gap-3 ${
                  isAvailable ? 'bg-secondary' : 'bg-surface'
                }`}
              >
                <div className="w-full flex items-baseline justify-between gap-2">
                  <h2 className="font-heading font-bold text-[18px] leading-[24px] text-text">
                    Table {table.number}
                  </h2>
                  <span className="font-sans font-normal text-[12px] leading-[18px] text-muted whitespace-nowrap">
                    {table.seats} seats · {table.area}
                  </span>
                </div>

                {isAvailable ? (
                  <span className="font-sans font-normal text-[12px] leading-[18px] text-primary">
                    Available
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-sm bg-warning text-text font-sans font-normal text-[12px] leading-[18px]">
                    Occupied
                  </span>
                )}

                <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                  {detailText}
                </p>

                {table.session && (
                  <button
                    type="button"
                    onClick={() => setSessionTable(table)}
                    data-testid="admin-table-session"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-background font-sans font-semibold text-[12px] leading-[18px] text-primary hover:bg-background/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Users className="w-3.5 h-3.5" aria-hidden="true" />
                    Session #{table.session.number} · {table.session.participantCount}{' '}
                    {table.session.participantCount === 1 ? 'guest' : 'guests'} · {table.session.orderCount}{' '}
                    {table.session.orderCount === 1 ? 'order' : 'orders'}
                  </button>
                )}

                <div className="w-full flex items-center justify-between gap-2 mt-auto">
                  {isAvailable ? (
                    <button
                      type="button"
                      onClick={() => setQrTable(table)}
                      className="inline-flex items-center gap-1.5 bg-surface text-text rounded-md px-4 py-2 font-sans font-semibold text-[13px] leading-[18px] hover:bg-surface/90 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <QrCode className="w-4 h-4" />
                      Show QR
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openManageTable(table)}
                      className="px-2.5 py-1.5 -ml-2.5 rounded-sm font-sans font-semibold text-[13px] leading-[18px] text-text hover:bg-background hover:text-primary transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      View order
                    </button>
                  )}
                  <div className="flex items-center gap-1">
                    {!isAvailable && (
                      <button
                        type="button"
                        onClick={() => setQrTable(table)}
                        aria-label={`Show QR for Table ${table.number}`}
                        title="Show QR"
                        className="p-1.5 rounded-sm text-muted hover:text-primary hover:bg-background transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <QrCode className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openManageTable(table)}
                      className="px-2 py-1 rounded-sm font-sans text-[12px] text-muted hover:text-primary hover:underline"
                    >
                      Manage
                    </button>
                  </div>
                </div>
              </motion.article>
            );
          })}
        </section>
      )}

      <div className="w-full flex flex-wrap items-center justify-between gap-4 pt-1 font-sans text-[12px] leading-[18px]">
        <p className="text-muted">
          Showing {pagedTables.length} of {filteredTables.length} tables · {activeAreaLabel}
        </p>

        <nav aria-label="Tables pagination" className="flex items-center gap-3 text-muted">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            className="hover:text-text disabled:opacity-40 transition-colors"
          >
            Previous
          </button>

          {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => (
            <button
              key={page}
              type="button"
              onClick={() => setCurrentPage(page)}
              aria-current={page === safePage ? 'page' : undefined}
              className={
                page === safePage ? 'font-semibold text-text' : 'hover:text-text transition-colors'
              }
            >
              {page}
            </button>
          ))}

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            className="hover:text-text disabled:opacity-40 transition-colors"
          >
            Next
          </button>
        </nav>
      </div>

      <AnimatePresence>
        {selectedTable && editDraft && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label={`Manage Table ${selectedTable.number}`}
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                setSelectedTable(null);
                setEditDraft(null);
              }}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.form
              onSubmit={handleSaveTable}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[420px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-sans text-[12px] text-primary">
                    {selectedTable.status} · {selectedTable.area}
                  </p>
                  <h3 className="font-heading font-bold text-[20px] leading-[28px] text-text">
                    Table {selectedTable.number}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTable(null);
                    setEditDraft(null);
                  }}
                  aria-label="Close table details"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {selectedTable.activeOrderNumber && (
                <div className="bg-background rounded-md p-3.5 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-sans text-[11px] text-muted block">Active order</span>
                    <span className="font-heading font-semibold text-[15px] text-text">
                      Order #{selectedTable.activeOrderNumber}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTable(null);
                      navigate('/admin/orders');
                    }}
                    className="px-3 py-1.5 rounded-sm bg-secondary text-primary font-sans font-semibold text-[12px]"
                  >
                    Manage order
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Table number</span>
                  <input
                    type="text"
                    required
                    value={editDraft.number}
                    onChange={(e) =>
                      setEditDraft((prev) => ({ ...prev, number: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Seats</span>
                  <input
                    type="number"
                    min="1"
                    max="32"
                    required
                    value={editDraft.seats}
                    onChange={(e) =>
                      setEditDraft((prev) => ({ ...prev, seats: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Floor area</span>
                  <select
                    value={editDraft.area}
                    onChange={(e) =>
                      setEditDraft((prev) => ({ ...prev, area: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    <option value="Main floor">Main floor</option>
                    <option value="Patio">Patio</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Assigned waiter</span>
                  <select
                    value={editDraft.waiterId}
                    onChange={(e) =>
                      setEditDraft((prev) => ({ ...prev, waiterId: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    <option value="">Unassigned</option>
                    {waiters.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  disabled={Boolean(selectedTable.activeOrderId)}
                  onClick={() => setDeleteTarget(selectedTable)}
                  title={
                    selectedTable.activeOrderId
                      ? 'Complete or cancel active order before deleting'
                      : 'Delete table'
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-danger hover:bg-danger/10 font-sans font-semibold text-[13px] disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTable(null);
                      setEditDraft(null);
                    }}
                    className="px-4 py-2 rounded-md bg-background font-sans font-semibold text-[13px] text-text"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="px-4 py-2 rounded-md bg-primary font-sans font-semibold text-[13px] text-surface disabled:opacity-50"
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
        {isAddOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label="Add table"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsAddOpen(false)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.form
              onSubmit={handleAddTable}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[400px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-heading font-bold text-[20px] leading-[28px] text-text">
                  Add table
                </h3>
                <button
                  type="button"
                  onClick={() => setIsAddOpen(false)}
                  aria-label="Close add table modal"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Table number</span>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 19"
                    value={newNumber}
                    onChange={(e) => setNewNumber(e.target.value)}
                    className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Seats</span>
                  <input
                    type="number"
                    min="1"
                    max="32"
                    required
                    value={newSeats}
                    onChange={(e) => setNewSeats(e.target.value)}
                    className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Area</span>
                <select
                  value={newArea}
                  onChange={(e) => setNewArea(e.target.value)}
                  className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="Main floor">Main floor</option>
                  <option value="Patio">Patio</option>
                </select>
              </label>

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
                  disabled={isSubmitting}
                  className="px-5 py-2.5 rounded-md bg-primary font-sans font-semibold text-[14px] text-surface disabled:opacity-50"
                >
                  {isSubmitting ? 'Adding...' : 'Add table'}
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
            aria-label={`Delete Table ${deleteTarget.number}`}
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
                Delete Table {deleteTarget.number}?
              </h3>
              <p className="font-sans text-[13px] text-muted">
                This takes the table off your floor and stops its QR code. Its past orders and
                payments stay in your reports. Tables with open or unpaid orders cannot be deleted.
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
                  {isSubmitting ? 'Deleting...' : 'Delete table'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {qrTable && <TableQrModal table={qrTable} onClose={closeQrModal} />}
        {sessionTable && (
          <TableSessionSheet
            key="table-session"
            area="admin"
            table={sessionTable}
            onClose={() => setSessionTable(null)}
            onChanged={() => loadData({ silent: true })}
          />
        )}
      </AnimatePresence>
    </>
  );
}
