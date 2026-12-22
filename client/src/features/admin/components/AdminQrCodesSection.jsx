import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Download,
  Eye,
  ExternalLink,
  Printer,
  QrCode,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import PageHeader from './PageHeader';
import { readQrBaseOrigin, writeQrBaseOrigin } from './TableQrModal';
import {
  getAdminQrCodes,
  getTableQrCode,
  regenerateTableQrCode,
  revokeTableQrCode,
} from '../../../services/adminService';
import { useAuth } from '../../../context/AuthContext';
import {
  QR_FOREGROUND_COLORS,
  buildScannableTableUrl,
  generateQrDataUrl,
  generateQrSvg,
  openPrintableTableTent,
  triggerFileDownload,
} from '../../../utils/qrGenerator';

function formatDateLabel(iso) {
  if (!iso) return 'Not generated';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export default function AdminQrCodesSection({ realtimeTick = 0 }) {
  const { user } = useAuth();
  const cafeTitle = (user?.cafe?.name || 'CafeFlow').toUpperCase();

  const [qrRows, setQrRows] = useState([]);
  const [searchParams] = useSearchParams();
  const [selectedTableId, setSelectedTableId] = useState(() => searchParams.get('table') || '');
  const [baseOrigin, setBaseOrigin] = useState(readQrBaseOrigin);
  const [selectedColorHex, setSelectedColorHex] = useState(QR_FOREGROUND_COLORS[0].hex);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Current customer QR paths keyed by tableId (memory only; never persisted)
  const [revealedPaths, setRevealedPaths] = useState({});
  const [showingId, setShowingId] = useState(null);
  const showAttemptedRef = useRef(new Set());
  const previewRef = useRef(null);
  const [qrPreviewDataUrl, setQrPreviewDataUrl] = useState('');
  const [qrPreviewSvg, setQrPreviewSvg] = useState('');
  const [copiedId, setCopiedId] = useState(null);
  const [updatedMessage, setUpdatedMessage] = useState('Synced');
  const [confirmAction, setConfirmAction] = useState(null); // { type: 'regenerate' | 'revoke', row }

  const loadQrCodes = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setIsLoading(true);
    }
    setError('');
    try {
      const list = await getAdminQrCodes();
      setQrRows(list);
      setSelectedTableId((prev) => prev || list[0]?.tableId || '');
      setUpdatedMessage('Synced with backend');
    } catch (err) {
      setError(err?.message || 'Unable to load table QR metadata.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadQrCodes();
  }, [loadQrCodes]);

  useEffect(() => {
    if (realtimeTick > 0) {
      loadQrCodes({ silent: true });
    }
  }, [realtimeTick, loadQrCodes]);

  const selectedRow = useMemo(
    () => qrRows.find((r) => r.tableId === selectedTableId) || qrRows[0] || null,
    [qrRows, selectedTableId]
  );

  // Fetch the table's existing QR (no rotation). Safe to call repeatedly.
  const showQr = useCallback(async (row, { scroll = false } = {}) => {
    if (!row) return;
    setSelectedTableId(row.tableId);
    if (scroll && previewRef.current?.scrollIntoView) {
      previewRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (!row.canShow) return;
    showAttemptedRef.current.add(row.tableId);
    setShowingId(row.tableId);
    setActionError('');
    try {
      const res = await getTableQrCode(row.tableId);
      if (res?.qr) {
        setQrRows((prev) => prev.map((r) => (r.tableId === row.tableId ? res.qr : r)));
      }
      if (res?.customerQrUrl) {
        setRevealedPaths((prev) => ({ ...prev, [row.tableId]: res.customerQrUrl }));
      }
    } catch (err) {
      setActionError(err?.message || 'Unable to load this table QR code.');
    } finally {
      setShowingId((curr) => (curr === row.tableId ? null : curr));
    }
  }, []);

  // Selecting a table shows its current QR automatically (once per table per visit).
  useEffect(() => {
    if (
      selectedRow &&
      selectedRow.canShow &&
      !revealedPaths[selectedRow.tableId] &&
      !showAttemptedRef.current.has(selectedRow.tableId)
    ) {
      showQr(selectedRow);
    }
  }, [selectedRow, revealedPaths, showQr]);

  const activeCustomerPath = selectedRow ? revealedPaths[selectedRow.tableId] || '' : '';
  const scannableUrl = useMemo(() => {
    if (!selectedRow || selectedRow.isRevoked || !activeCustomerPath) return '';
    return buildScannableTableUrl(activeCustomerPath, baseOrigin);
  }, [selectedRow, activeCustomerPath, baseOrigin]);

  useEffect(() => {
    let cancelled = false;
    if (!scannableUrl) {
      setQrPreviewDataUrl('');
      setQrPreviewSvg('');
      return undefined;
    }

    Promise.all([
      generateQrDataUrl(scannableUrl, { colorDark: selectedColorHex, width: 512 }),
      generateQrSvg(scannableUrl, { colorDark: selectedColorHex, width: 256 }),
    ])
      .then(([dataUrl, svg]) => {
        if (!cancelled) {
          setQrPreviewDataUrl(dataUrl);
          setQrPreviewSvg(svg);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQrPreviewDataUrl('');
          setQrPreviewSvg('');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [scannableUrl, selectedColorHex]);

  const handleConfirmAction = async () => {
    if (!confirmAction || isSubmitting) return;
    const { type, row } = confirmAction;
    setIsSubmitting(true);
    setActionError('');
    try {
      if (type === 'regenerate') {
        const res = await regenerateTableQrCode(row.tableId);
        if (res?.qr) {
          setQrRows((prev) =>
            prev.map((r) => (r.tableId === row.tableId ? res.qr : r))
          );
        }
        if (res?.customerQrUrl) {
          setRevealedPaths((prev) => ({ ...prev, [row.tableId]: res.customerQrUrl }));
        }
        setSelectedTableId(row.tableId);
        setUpdatedMessage(`Table ${row.tableNumber} real QR generated`);
      } else if (type === 'revoke') {
        const res = await revokeTableQrCode(row.tableId);
        if (res?.qr) {
          setQrRows((prev) =>
            prev.map((r) => (r.tableId === row.tableId ? res.qr : r))
          );
        }
        setRevealedPaths((prev) => {
          const next = { ...prev };
          delete next[row.tableId];
          return next;
        });
        showAttemptedRef.current.delete(row.tableId);
        setUpdatedMessage(`Table ${row.tableNumber} QR revoked`);
      }
      setConfirmAction(null);
    } catch (err) {
      setActionError(err?.message || 'Unable to update QR code.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyUrl = (tableId, fullUrl) => {
    if (!fullUrl) return;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(fullUrl).catch(() => {});
    }
    setCopiedId(tableId);
    window.setTimeout(() => {
      setCopiedId((curr) => (curr === tableId ? null : curr));
    }, 1500);
  };

  const handleDownloadPng = () => {
    if (!selectedRow || !qrPreviewDataUrl) return;
    triggerFileDownload(
      `table-${selectedRow.tableNumber}-qr-v${selectedRow.version}.png`,
      qrPreviewDataUrl
    );
  };

  const handleDownloadSvg = () => {
    if (!selectedRow || !qrPreviewSvg) return;
    triggerFileDownload(
      `table-${selectedRow.tableNumber}-qr-v${selectedRow.version}.svg`,
      qrPreviewSvg,
      'image/svg+xml;charset=utf-8'
    );
  };

  const handlePrintTent = () => {
    if (!selectedRow || !qrPreviewDataUrl) return;
    const opened = openPrintableTableTent({
      cafeTitle,
      tableNumber: selectedRow.tableNumber,
      area: selectedRow.area,
      printFormat: selectedRow.printFormat,
      qrDataUrl: qrPreviewDataUrl,
      brandColor: selectedColorHex,
    });
    if (!opened) {
      setActionError('Please allow pop-ups in your browser to open the print table-tent sheet.');
    }
  };

  return (
    <>
      <PageHeader
        title="QR codes"
        subtitle="Generate real, phone-scannable QR codes for every table."
        actionLabel="Refresh QR list"
        feedbackLabel="Updated"
        onAction={() => loadQrCodes({ silent: false })}
      />

      {(error || actionError) && (
        <div
          role="alert"
          className="w-full bg-danger/10 border border-danger/30 text-danger rounded-md px-4 py-3 flex items-center justify-between gap-3 font-sans text-[13px]"
        >
          <span>{error || actionError}</span>
          {error && (
            <button
              type="button"
              onClick={() => loadQrCodes({ silent: false })}
              className="inline-flex items-center gap-1.5 font-semibold underline"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="w-full h-[320px] bg-surface rounded-lg animate-pulse" />
      ) : !selectedRow ? (
        <div className="w-full bg-surface rounded-lg p-8 text-center font-sans text-[14px] text-muted">
          No tables available. Create a table first to generate its QR code.
        </div>
      ) : (
        <div className="w-full grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22 }}
            aria-label="Table QR generator"
            className="bg-surface rounded-lg p-6 flex flex-col items-start gap-4"
          >
            <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
              Table QR generator
            </h2>

            <label className="w-full bg-background rounded-md p-4 flex flex-col gap-0.5 cursor-pointer focus-within:ring-2 focus-within:ring-primary">
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Table
              </span>
              <select
                value={selectedRow.tableId}
                onChange={(e) => setSelectedTableId(e.target.value)}
                className="w-full bg-transparent font-sans font-normal text-[14px] leading-[22px] text-text focus:outline-none cursor-pointer"
              >
                {qrRows.map((t) => (
                  <option key={t.tableId} value={t.tableId}>
                    Table {t.tableNumber} · {t.area} ({t.isRevoked ? 'Revoked' : `v${t.version}`})
                  </option>
                ))}
              </select>
            </label>

            <label className="w-full bg-background rounded-md p-4 flex flex-col gap-0.5 focus-within:ring-2 focus-within:ring-primary">
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                QR Base URL (use LAN IP or domain for mobile camera scanning)
              </span>
              <input
                type="url"
                value={baseOrigin}
                onChange={(e) => {
                  setBaseOrigin(e.target.value);
                  writeQrBaseOrigin(e.target.value);
                }}
                placeholder="https://your-cafe-domain.com"
                className="w-full bg-transparent font-sans font-normal text-[13px] leading-[20px] text-text focus:outline-none"
              />
            </label>

            <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="bg-background rounded-md p-3.5 flex flex-col gap-0.5 cursor-pointer focus-within:ring-2 focus-within:ring-primary">
                <span className="font-sans text-[12px] text-muted">QR color</span>
                <select
                  value={selectedColorHex}
                  onChange={(e) => setSelectedColorHex(e.target.value)}
                  className="w-full bg-transparent font-sans text-[13px] text-text focus:outline-none cursor-pointer"
                >
                  {QR_FOREGROUND_COLORS.map((c) => (
                    <option key={c.id} value={c.hex}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="bg-background rounded-md p-3.5 flex flex-col gap-0.5">
                <span className="font-sans text-[12px] text-muted">Status &amp; version</span>
                <span className="font-sans text-[13px] text-text">
                  {selectedRow.isRevoked ? 'Revoked' : `Active · v${selectedRow.version}`}
                </span>
              </div>
            </div>

            {scannableUrl ? (
              <div className="w-full bg-secondary rounded-md p-4 flex flex-col gap-2.5">
                <span className="font-sans font-semibold text-[12px] text-primary">
                  Active scannable QR link ready (ISO/IEC 18004)
                </span>
                <code className="font-mono text-[11px] text-text break-all bg-surface/90 rounded px-2.5 py-2">
                  {scannableUrl}
                </code>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleCopyUrl(selectedRow.tableId, scannableUrl)}
                    className="px-3 py-1.5 rounded-sm bg-primary text-surface font-sans font-semibold text-[12px]"
                  >
                    {copiedId === selectedRow.tableId ? 'Link copied' : 'Copy link'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadPng}
                    disabled={!qrPreviewDataUrl}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-sm bg-surface text-text font-sans font-semibold text-[12px] disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    PNG
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadSvg}
                    disabled={!qrPreviewSvg}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-sm bg-surface text-text font-sans font-semibold text-[12px] disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    SVG
                  </button>
                  <button
                    type="button"
                    onClick={handlePrintTent}
                    disabled={!qrPreviewDataUrl}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-sm bg-surface text-text font-sans font-semibold text-[12px] disabled:opacity-50"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print tent
                  </button>
                  <a
                    href={scannableUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-sm bg-surface text-primary font-sans font-semibold text-[12px] hover:underline"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open
                  </a>
                </div>
              </div>
            ) : showingId === selectedRow.tableId ? (
              <p className="font-sans text-[12px] leading-[18px] text-muted">
                Loading Table {selectedRow.tableNumber}&rsquo;s QR code…
              </p>
            ) : selectedRow.isRevoked ? (
              <p className="font-sans text-[12px] leading-[18px] text-muted">
                This table&rsquo;s QR is revoked. Click <strong>Generate QR</strong> to issue a new
                one for Table {selectedRow.tableNumber}.
              </p>
            ) : (
              <p className="font-sans text-[12px] leading-[18px] text-muted">
                This QR was created before re-showing was supported, so it can&rsquo;t be displayed
                again. Click <strong>Generate QR</strong> once — after that you can show and
                re-print it any time without changing it.
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <motion.button
                type="button"
                disabled={isSubmitting}
                onClick={() =>
                  setConfirmAction({ type: 'regenerate', row: selectedRow })
                }
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.97 }}
                transition={{ duration: 0.14 }}
                className={`rounded-md px-5 py-2.5 font-sans font-semibold text-[14px] leading-[20px] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  selectedRow.canShow ? 'bg-background text-text' : 'bg-primary text-surface'
                }`}
              >
                {selectedRow.canShow ? 'Regenerate QR' : 'Generate QR'}
              </motion.button>

              {!selectedRow.isRevoked && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setConfirmAction({ type: 'revoke', row: selectedRow })}
                  className="px-4 py-2.5 rounded-md bg-danger/10 text-danger font-sans font-semibold text-[13px] disabled:opacity-50"
                >
                  Revoke QR
                </button>
              )}
            </div>
          </motion.section>

          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.05 }}
            ref={previewRef}
            aria-label="Table QR code preview"
            className="bg-secondary rounded-lg p-8 flex flex-col items-center text-center gap-4"
          >
            <div className="flex flex-col gap-1">
              <p
                className="font-heading font-bold text-[16px] leading-[24px] tracking-wide"
                style={{ color: selectedColorHex }}
              >
                {cafeTitle}
              </p>
              <p
                className="font-sans font-normal text-[12px] leading-[18px]"
                style={{ color: selectedColorHex }}
              >
                Good food is a scan away.
              </p>
            </div>

            <div className="bg-surface rounded-md p-4">
              {selectedRow.isRevoked ? (
                <div className="w-[180px] h-[180px] flex flex-col items-center justify-center gap-2 text-danger">
                  <ShieldAlert className="w-8 h-8" />
                  <span className="font-sans font-semibold text-[12px]">QR Revoked</span>
                </div>
              ) : qrPreviewDataUrl ? (
                <img
                  src={qrPreviewDataUrl}
                  alt={`Scannable QR code for Table ${selectedRow.tableNumber}`}
                  className="w-[180px] h-[180px] block"
                />
              ) : (
                <div className="w-[180px] h-[180px] flex flex-col items-center justify-center gap-2 px-3 text-muted">
                  <QrCode
                    className={`w-10 h-10 text-primary/60 ${
                      showingId === selectedRow.tableId ? 'animate-pulse' : ''
                    }`}
                  />
                  <span className="font-sans text-[12px] leading-[16px]">
                    {showingId === selectedRow.tableId
                      ? 'Loading QR…'
                      : 'Click \u201cGenerate QR\u201d to create this table\u2019s QR'}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <p
                className="font-heading font-bold text-[18px] leading-[24px]"
                style={{ color: selectedColorHex }}
              >
                TABLE {selectedRow.tableNumber}
              </p>
              <p
                className="font-sans font-semibold text-[12px] leading-[18px]"
                style={{ color: selectedColorHex }}
              >
                Scan · Order · Enjoy
              </p>
            </div>

            <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
              {qrPreviewDataUrl
                ? 'Live ISO/IEC 18004 QR code — ready to scan with your phone camera'
                : 'Showing a QR never changes it — printed codes keep working until you regenerate'}
            </p>
          </motion.section>
        </div>
      )}

      <motion.section
        aria-label="Table QR links"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.08 }}
        className="w-full bg-surface rounded-lg overflow-hidden"
      >
        <div className="w-full p-5 flex items-start justify-between gap-4">
          <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
            Table QR links
          </h2>
          <span className="font-sans font-normal text-[12px] leading-[18px] text-muted whitespace-nowrap">
            {updatedMessage}
          </span>
        </div>

        <div className="w-full overflow-x-auto">
          <div className="min-w-[660px]">
            <div className="bg-background p-3 grid grid-cols-5 gap-4">
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Table
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Link status
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Scans today
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Last generated
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Action
              </span>
            </div>

            {qrRows.map((row) => (
              <div
                key={row.tableId}
                className="p-4 grid grid-cols-5 gap-4 items-center border-b border-border last:border-b-0 font-sans font-normal text-[14px] leading-[22px] text-text hover:bg-background/40 transition-colors"
              >
                <span>Table {row.tableNumber}</span>
                <span className={row.isRevoked ? 'text-danger font-medium' : ''}>
                  {row.isRevoked ? 'Revoked' : `Active (v${row.version})`}
                </span>
                <span>{row.scansToday}</span>
                <span>{formatDateLabel(row.lastGeneratedAt)}</span>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {row.canShow ? (
                    <>
                      <button
                        type="button"
                        onClick={() => showQr(row, { scroll: true })}
                        disabled={showingId === row.tableId}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-secondary text-primary font-sans font-semibold text-[12px] hover:bg-primary hover:text-surface transition-colors disabled:opacity-60"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        {showingId === row.tableId ? 'Loading…' : 'Show QR'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTableId(row.tableId);
                          setConfirmAction({ type: 'regenerate', row });
                        }}
                        className="font-sans font-normal text-[13px] text-muted hover:text-text hover:underline"
                      >
                        Regenerate
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTableId(row.tableId);
                        setConfirmAction({ type: 'regenerate', row });
                      }}
                      className="font-sans font-normal text-[13px] text-primary hover:underline"
                    >
                      Generate QR
                    </button>
                  )}
                  {!row.isRevoked && (
                    <button
                      type="button"
                      onClick={() => setConfirmAction({ type: 'revoke', row })}
                      className="font-sans font-normal text-[13px] text-danger hover:underline"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </motion.section>

      <AnimatePresence>
        {confirmAction && (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label="Confirm QR code change"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setConfirmAction(null)}
              className="fixed inset-0 bg-text/50 backdrop-blur-[1px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[400px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-heading font-bold text-[18px] text-text">
                  {confirmAction.type === 'regenerate'
                    ? `${confirmAction.row.canShow ? 'Replace' : 'Generate'} QR for Table ${confirmAction.row.tableNumber}?`
                    : `Revoke QR for Table ${confirmAction.row.tableNumber}?`}
                </h3>
                <button
                  type="button"
                  onClick={() => setConfirmAction(null)}
                  aria-label="Close confirmation"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="font-sans text-[13px] text-muted">
                {confirmAction.type === 'regenerate'
                  ? confirmAction.row.canShow
                    ? 'You only need this if the printed QR was lost or leaked. A new code is created and the currently printed QR stops working immediately — use “Show QR” to just view or re-print it.'
                    : 'This creates a scannable QR for this table. Any older printed QR for this table stops working. After this you can show and re-print it any time without changing it.'
                  : 'Guests scanning this table QR will be blocked until you generate a new link.'}
              </p>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmAction(null)}
                  className="px-4 py-2 rounded-md bg-background font-sans font-semibold text-[13px] text-text"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleConfirmAction}
                  className={`px-4 py-2 rounded-md font-sans font-semibold text-[13px] text-surface disabled:opacity-50 ${
                    confirmAction.type === 'regenerate' ? 'bg-primary' : 'bg-danger'
                  }`}
                >
                  {isSubmitting
                    ? 'Generating...'
                    : confirmAction.type === 'regenerate'
                      ? 'Confirm & generate'
                      : 'Confirm revoke'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
