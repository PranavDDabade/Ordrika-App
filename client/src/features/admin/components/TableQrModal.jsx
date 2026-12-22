import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Download, ExternalLink, Printer, QrCode, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { getTableQrCode } from '../../../services/adminService';
import { useAuth } from '../../../context/AuthContext';
import {
  QR_FOREGROUND_COLORS,
  buildScannableTableUrl,
  generateQrDataUrl,
  openPrintableTableTent,
  triggerFileDownload,
} from '../../../utils/qrGenerator';

export const QR_BASE_ORIGIN_KEY = 'cafeflow_admin_qr_base_origin';

export function readQrBaseOrigin() {
  try {
    const saved = window.localStorage.getItem(QR_BASE_ORIGIN_KEY);
    if (saved) return saved;
  } catch {
    /* storage unavailable */
  }
  return typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : 'http://localhost:5173';
}

export function writeQrBaseOrigin(origin) {
  try {
    window.localStorage.setItem(QR_BASE_ORIGIN_KEY, String(origin || ''));
  } catch {
    /* storage unavailable */
  }
}

/**
 * Shows a table's CURRENT QR code (never rotates it), ready to download or print.
 * `table` needs { id, number, area }.
 */
export default function TableQrModal({ table, onClose }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const cafeTitle = (user?.cafe?.name || 'CafeFlow').toUpperCase();
  const brandColor = QR_FOREGROUND_COLORS[0].hex;

  const [state, setState] = useState({ status: 'loading', url: '', dataUrl: '', qr: null });

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading', url: '', dataUrl: '', qr: null });

    (async () => {
      try {
        const res = await getTableQrCode(table.id);
        if (cancelled) return;
        if (!res?.customerQrUrl) {
          setState({ status: 'unavailable', url: '', dataUrl: '', qr: res?.qr || null });
          return;
        }
        const url = buildScannableTableUrl(res.customerQrUrl, readQrBaseOrigin());
        const dataUrl = url ? await generateQrDataUrl(url, { colorDark: brandColor, width: 512 }) : '';
        if (!cancelled) setState({ status: 'ready', url, dataUrl, qr: res.qr });
      } catch (err) {
        if (!cancelled) {
          setState({
            status: 'error',
            url: '',
            dataUrl: '',
            qr: null,
            message: err?.message || 'Unable to load this QR code.',
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [table.id, brandColor]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const goToQrPage = () => {
    onClose();
    navigate(`/admin/qr-codes?table=${encodeURIComponent(table.id)}`);
  };

  const handlePrint = () => {
    if (!state.dataUrl) return;
    openPrintableTableTent({
      cafeTitle,
      tableNumber: table.number,
      area: table.area,
      printFormat: state.qr?.printFormat,
      qrDataUrl: state.dataUrl,
      brandColor,
    });
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center px-4"
      role="dialog"
      aria-modal="true"
      aria-label={`QR code for Table ${table.number}`}
    >
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 bg-text/50 backdrop-blur-[1px]"
      />
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        transition={{ duration: 0.18 }}
        className="relative z-10 w-full max-w-[360px] bg-surface rounded-lg p-6 flex flex-col items-center gap-4 border border-border shadow-xl text-center"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close QR code"
          className="absolute right-3 top-3 p-1.5 rounded-sm bg-background text-text"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex flex-col gap-0.5">
          <h3 className="font-heading font-bold text-[18px] text-text">Table {table.number}</h3>
          <p className="font-sans text-[12px] text-muted">
            {table.area}
            {state.qr?.version ? ` · QR v${state.qr.version}` : ''}
          </p>
        </div>

        <div className="bg-secondary rounded-md p-4">
          {state.status === 'ready' && state.dataUrl ? (
            <motion.img
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.2 }}
              src={state.dataUrl}
              alt={`Scannable QR code for Table ${table.number}`}
              className="w-[200px] h-[200px] block bg-surface rounded-sm"
            />
          ) : (
            <div className="w-[200px] h-[200px] flex flex-col items-center justify-center gap-2 px-3 text-muted">
              <QrCode
                className={`w-10 h-10 text-primary/60 ${
                  state.status === 'loading' ? 'animate-pulse' : ''
                }`}
              />
              <span className="font-sans text-[12px] leading-[16px]">
                {state.status === 'loading'
                  ? 'Loading QR…'
                  : state.status === 'error'
                    ? state.message
                    : state.qr?.isRevoked
                      ? 'This QR is revoked.'
                      : 'This QR was created before it could be re-shown.'}
              </span>
            </div>
          )}
        </div>

        {state.status === 'ready' ? (
          <>
            <p className="font-sans text-[12px] leading-[18px] text-muted">
              This is the table&rsquo;s current QR — showing it never changes it.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() =>
                  triggerFileDownload(
                    `table-${table.number}-qr-v${state.qr?.version || 1}.png`,
                    state.dataUrl
                  )
                }
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-sm bg-primary text-surface font-sans font-semibold text-[12px]"
              >
                <Download className="w-3.5 h-3.5" />
                PNG
              </button>
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-sm bg-background text-text font-sans font-semibold text-[12px]"
              >
                <Printer className="w-3.5 h-3.5" />
                Print tent
              </button>
              <a
                href={state.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-sm bg-background text-primary font-sans font-semibold text-[12px] hover:underline"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open
              </a>
            </div>
            <button
              type="button"
              onClick={goToQrPage}
              className="font-sans text-[12px] text-muted hover:text-primary hover:underline"
            >
              More options (colour, base URL, SVG)
            </button>
          </>
        ) : state.status !== 'loading' ? (
          <button
            type="button"
            onClick={goToQrPage}
            className="px-4 py-2 rounded-md bg-primary text-surface font-sans font-semibold text-[13px]"
          >
            Generate QR on the QR codes page
          </button>
        ) : null}
      </motion.div>
    </div>
  );
}
