import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Search, X } from 'lucide-react';
import { formatOrderStatusLabel } from '../../../services/adminService.js';
import { formatPaise } from '../../../utils/currency.js';
import { describeOrderPlace } from '../../../utils/orderDisplay.js';
import { ADMIN_NAV_ITEMS } from '../data/adminDashboardData';

export default function CommandPaletteModal({
  isOpen,
  onClose,
  recentOrders = [],
  popularItems = [],
  onExportCsv,
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);
  const navigate = useNavigate();

  const allCommands = useMemo(() => {
    const navCommands = ADMIN_NAV_ITEMS.map((item) => ({
      id: `nav-${item.id}`,
      group: 'Navigation',
      title: item.label,
      subtitle: item.path,
      action: () => navigate(item.path),
    }));

    const orderCommands = (recentOrders || []).slice(0, 5).map((order) => {
      const itemCount = (order.items || []).reduce((s, i) => s + (i.quantity || 0), 0);
      return {
        id: `order-${order.orderNumber}`,
        group: 'Recent orders',
        title: `Order #${order.orderNumber} · ${describeOrderPlace(order)}`,
        subtitle: `${itemCount} items · ${formatPaise(order.totalPaise)} · ${formatOrderStatusLabel(order.status)}`,
        action: () => navigate('/admin/orders'),
      };
    });

    const dishCommands = (popularItems || []).slice(0, 5).map((dish) => ({
      id: `dish-${dish.name}`,
      group: 'Popular menu items',
      title: dish.name,
      subtitle: `${dish.unitsSold} sold · ${formatPaise(dish.revenuePaise)}`,
      action: () => navigate('/admin/menu'),
    }));

    const quickCommands = [
      ...(onExportCsv
        ? [
            {
              id: 'action-export',
              group: 'Actions',
              title: 'Download Excel report',
              subtitle: 'Export formatted multi-sheet Excel report (.xlsx)',
              action: () => onExportCsv(),
            },
          ]
        : []),
    ];

    return [...navCommands, ...quickCommands, ...orderCommands, ...dishCommands];
  }, [navigate, recentOrders, popularItems, onExportCsv]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allCommands.slice(0, 9);
    return allCommands.filter(
      (cmd) =>
        cmd.title.toLowerCase().includes(q) ||
        cmd.subtitle.toLowerCase().includes(q) ||
        cmd.group.toLowerCase().includes(q)
    );
  }, [allCommands, query]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActiveIndex((prev) => (results.length ? (prev + 1) % results.length : 0));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveIndex((prev) =>
          results.length ? (prev - 1 + results.length) % results.length : 0
        );
      } else if (event.key === 'Enter' && results[activeIndex]) {
        event.preventDefault();
        results[activeIndex].action();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeIndex, isOpen, onClose, results]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4"
          role="dialog"
          aria-modal="true"
          aria-label="Command palette"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -8 }}
            transition={{ duration: 0.16 }}
            className="relative z-10 w-full max-w-[540px] bg-surface rounded-lg shadow-2xl border border-border overflow-hidden"
          >
            <div className="p-4 border-b border-border flex items-center gap-3">
              <Search className="w-4 h-4 text-muted shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                placeholder="Search pages, orders, menu items, or actions…"
                aria-label="Command palette search"
                className="w-full bg-transparent font-sans font-normal text-[14px] leading-[22px] text-text placeholder:text-muted focus:outline-none"
              />
              <button
                type="button"
                onClick={onClose}
                aria-label="Close command palette"
                className="p-1 rounded-sm text-muted hover:text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-[340px] overflow-y-auto p-2 flex flex-col gap-1">
              {results.length === 0 ? (
                <p className="py-8 text-center font-sans text-[14px] text-muted">
                  No matching commands for “{query}”
                </p>
              ) : (
                results.map((cmd, index) => {
                  const isSelected = index === activeIndex;
                  return (
                    <button
                      key={cmd.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => {
                        cmd.action();
                        onClose();
                      }}
                      className={`w-full px-3 py-2.5 rounded-md flex items-center justify-between gap-3 text-left transition-colors ${
                        isSelected ? 'bg-secondary/60 text-primary' : 'hover:bg-background text-text'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-sans font-semibold text-[13px] leading-[18px] truncate">
                          {cmd.title}
                        </p>
                        <p className="font-sans font-normal text-[12px] leading-[18px] text-muted truncate">
                          {cmd.group} · {cmd.subtitle}
                        </p>
                      </div>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0 text-muted" />
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
