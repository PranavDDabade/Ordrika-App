import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Search, X } from 'lucide-react';
import { PLATFORM_NAV_ITEMS } from '../data/platformData';

export default function PlatformCommandPalette({
  isOpen,
  onClose,
  recentCafes = [],
  isSuperAdmin = false,
  onRefresh,
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);
  const navigate = useNavigate();

  const commands = useMemo(() => {
    const allowedNav = isSuperAdmin
      ? PLATFORM_NAV_ITEMS
      : PLATFORM_NAV_ITEMS.filter((item) => item.id !== 'revenue');

    const navCmds = allowedNav.map((item) => ({
      id: `pnav-${item.id}`,
      group: 'Platform',
      title: item.label,
      subtitle: item.path,
      action: () => navigate(item.path),
    }));

    const cafeCmds = (recentCafes || []).map((cafe) => ({
      id: `pcafe-${cafe.id}`,
      group: 'Cafes',
      title: cafe.name,
      subtitle: `${cafe.location || cafe.slug} · ${cafe.status}`,
      action: () => navigate('/platform/cafes'),
    }));

    const actionCmds = onRefresh
      ? [
          {
            id: 'paction-refresh',
            group: 'Actions',
            title: 'Refresh platform data',
            subtitle: 'Reload live statistics and directories from server',
            action: () => onRefresh(),
          },
        ]
      : [];

    return [...navCmds, ...actionCmds, ...cafeCmds];
  }, [isSuperAdmin, navigate, onRefresh, recentCafes]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands.slice(0, 8);
    return commands.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.subtitle.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q)
    );
  }, [commands, query]);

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
          aria-label="Global platform search"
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
                placeholder="Search platform pages, cafes, or actions…"
                aria-label="Global search input"
                className="w-full bg-transparent font-sans font-normal text-[14px] leading-[22px] text-text placeholder:text-muted focus:outline-none"
              />
              <button
                type="button"
                onClick={onClose}
                aria-label="Close global search"
                className="p-1 rounded-sm text-muted hover:text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-[340px] overflow-y-auto p-2 flex flex-col gap-1">
              {results.length === 0 ? (
                <p className="py-8 text-center font-sans text-[14px] text-muted">
                  No matching records for &ldquo;{query}&rdquo;
                </p>
              ) : (
                results.map((cmd, idx) => {
                  const selected = idx === activeIndex;
                  return (
                    <button
                      key={cmd.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        cmd.action();
                        onClose();
                      }}
                      className={`w-full text-left px-3 py-2.5 rounded-sm flex items-center justify-between gap-3 transition-colors ${
                        selected ? 'bg-secondary/70 text-primary' : 'hover:bg-background text-text'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-sans font-semibold text-[14px] leading-[20px] truncate">
                          {cmd.title}
                        </p>
                        <p className="font-sans font-normal text-[12px] leading-[18px] text-muted truncate">
                          {cmd.group} · {cmd.subtitle}
                        </p>
                      </div>
                      <ArrowRight className="w-4 h-4 shrink-0 text-muted" />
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
