import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Minus, Plus, RefreshCw, Search } from 'lucide-react';
import * as kitchenService from '../../../services/kitchenService.js';

const FILTERS = [
  { id: 'all', label: 'All items' },
  { id: 'out', label: 'Out of stock' },
  { id: 'low', label: 'Running low' },
];

/**
 * Kitchen stock board: switch dishes off the moment they run out, or set how many
 * portions are left so the menu turns them off by itself at zero.
 */
export default function KitchenStockPanel({ refreshTick = 0 }) {
  const [data, setData] = useState({ categories: [], items: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [drafts, setDrafts] = useState({});

  const load = useCallback(async () => {
    try {
      setData(await kitchenService.getKitchenMenu());
      setError('');
    } catch (err) {
      setError(err?.message || 'Unable to load the menu.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshTick]);

  const update = async (item, body) => {
    setBusyId(item.id);
    setError('');
    try {
      const updated = await kitchenService.updateKitchenMenuStock(item.id, body);
      if (updated) {
        setData((prev) => ({ ...prev, items: prev.items.map((it) => (it.id === item.id ? { ...it, ...updated } : it)) }));
        setDrafts((d) => {
          const next = { ...d };
          delete next[item.id];
          return next;
        });
      }
    } catch (err) {
      setError(err?.message || `Could not update ${item.name}.`);
    } finally {
      setBusyId('');
    }
  };

  const commitDraft = (item) => {
    if (drafts[item.id] === undefined) return;
    const raw = String(drafts[item.id]).trim();
    if (raw === '' && item.stockQuantity === null) return;
    if (raw !== '' && Number(raw) === item.stockQuantity) return;
    update(item, { stockQuantity: raw === '' ? null : Number(raw) });
  };

  const counts = useMemo(
    () => ({
      out: data.items.filter((i) => i.availability !== 'Available').length,
      low: data.items.filter((i) => i.availability === 'Available' && i.stockQuantity !== null && i.stockQuantity <= 5).length,
    }),
    [data.items]
  );

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const visible = data.items.filter((i) => {
      if (q && !i.name.toLowerCase().includes(q)) return false;
      if (filter === 'out') return i.availability !== 'Available';
      if (filter === 'low') return i.availability === 'Available' && i.stockQuantity !== null && i.stockQuantity <= 5;
      return true;
    });
    return data.categories
      .map((c) => ({ ...c, items: visible.filter((i) => i.categoryId === c.id) }))
      .filter((c) => c.items.length > 0);
  }, [data, query, filter]);

  if (loading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <div key={n} className="h-[92px] rounded-lg bg-surface/60 animate-pulse" />
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative flex-1 min-w-[200px] max-w-[360px]">
          <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a dish…"
            aria-label="Find a dish"
            className="w-full h-10 pl-9 pr-3 rounded-md bg-surface font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </label>
        <div className="flex gap-1.5" role="tablist" aria-label="Stock filter">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={`h-9 px-3 rounded-sm font-sans text-[12px] font-semibold transition-colors ${
                filter === f.id ? 'bg-primary text-surface' : 'bg-surface text-text hover:bg-secondary/60'
              }`}
            >
              {f.label}
              {f.id !== 'all' && counts[f.id] > 0 && (
                <span className={`ml-1.5 px-1.5 rounded-sm ${filter === f.id ? 'bg-surface/20' : 'bg-warning text-danger'}`}>{counts[f.id]}</span>
              )}
            </button>
          ))}
        </div>
        <button type="button" onClick={load} aria-label="Reload stock" className="h-9 w-9 rounded-sm bg-surface text-primary flex items-center justify-center hover:bg-secondary/60">
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-warning border border-danger/25 px-4 py-2.5 font-sans text-[13px] text-danger">
          {error}
        </p>
      )}

      {grouped.length === 0 ? (
        <div className="rounded-lg bg-surface/70 px-4 py-8 text-center font-sans text-[13px] text-muted">
          {filter === 'out' ? 'Everything is in stock.' : filter === 'low' ? 'Nothing is running low.' : 'No dishes match.'}
        </div>
      ) : (
        grouped.map((cat) => (
          <section key={cat.id} className="flex flex-col gap-2.5" aria-label={cat.name}>
            <h2 className="font-heading font-semibold text-[15px] text-text px-1">{cat.name}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {cat.items.map((item) => {
                const available = item.availability === 'Available';
                const busy = busyId === item.id;
                const draft = drafts[item.id];
                const qtyValue = draft !== undefined ? draft : item.stockQuantity === null ? '' : String(item.stockQuantity);
                const low = available && item.stockQuantity !== null && item.stockQuantity <= 5;
                return (
                  <motion.article
                    key={item.id}
                    layout
                    className={`rounded-lg p-3.5 flex flex-col gap-2.5 transition-colors ${available ? 'bg-surface' : 'bg-surface/60 ring-1 ring-danger/30'}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className={`font-sans font-semibold text-[14px] leading-[19px] ${available ? 'text-text' : 'text-muted line-through decoration-danger/60'}`}>{item.name}</p>
                        <p className={`font-sans text-[11px] ${available ? (low ? 'text-danger font-semibold' : 'text-muted') : 'text-danger'}`}>
                          {!available
                            ? item.soldOutReason || 'Sold out'
                            : item.stockQuantity === null
                              ? 'Not counting portions'
                              : `${item.stockQuantity} portion${item.stockQuantity === 1 ? '' : 's'} left`}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={available}
                        aria-label={`${item.name} ${available ? 'in stock' : 'out of stock'}`}
                        disabled={busy}
                        onClick={() => update(item, { availability: available ? 'Sold out' : 'Available' })}
                        className={`relative w-[52px] h-7 rounded-full shrink-0 transition-colors disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${
                          available ? 'bg-success' : 'bg-danger'
                        }`}
                      >
                        <motion.span
                          layout
                          transition={{ type: 'spring', stiffness: 500, damping: 32 }}
                          className={`absolute top-1 w-5 h-5 rounded-full bg-surface shadow ${available ? 'right-1' : 'left-1'}`}
                        />
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-sans text-[11px] text-muted mr-auto">Portions left</span>
                      <button
                        type="button"
                        aria-label={`One less ${item.name}`}
                        disabled={busy || item.stockQuantity === null || item.stockQuantity === 0}
                        onClick={() => update(item, { stockQuantity: Math.max(0, (item.stockQuantity || 0) - 1) })}
                        className="w-8 h-8 rounded-sm bg-background text-primary flex items-center justify-center disabled:opacity-40"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        min="0"
                        inputMode="numeric"
                        value={qtyValue}
                        placeholder="∞"
                        disabled={busy}
                        aria-label={`Portions of ${item.name} left`}
                        onChange={(e) => setDrafts((d) => ({ ...d, [item.id]: e.target.value }))}
                        onBlur={() => commitDraft(item)}
                        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                        className="w-16 h-8 rounded-sm bg-background text-center font-sans font-semibold text-[14px] text-text tabular focus:outline-none focus:ring-2 focus:ring-primary"
                      />
                      <button
                        type="button"
                        aria-label={`One more ${item.name}`}
                        disabled={busy || item.stockQuantity === null}
                        onClick={() => update(item, { stockQuantity: item.stockQuantity + 1 })}
                        className="w-8 h-8 rounded-sm bg-background text-primary flex items-center justify-center disabled:opacity-40"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </motion.article>
                );
              })}
            </div>
          </section>
        ))
      )}
      <p className="font-sans text-[11px] text-muted">
        Leave “Portions left” empty to stop counting. At 0 the dish is switched off on the guest menu automatically; guests already see “Only N left” at 5 or fewer.
      </p>
    </div>
  );
}
