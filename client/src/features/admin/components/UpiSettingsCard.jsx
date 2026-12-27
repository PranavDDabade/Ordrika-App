import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, ImagePlus, Loader2, Smartphone, Trash2 } from 'lucide-react';
import { updateAdminPreferences } from '../../../services/adminService';
import { resolveServerAssetUrl } from '../../../services/apiClient';
import { uploadCafeImage } from '../../../utils/imageUpload';

const VPA_PATTERN = /^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9.-]{1,63}$/i;

/**
 * The cafe's own UPI ID. Guests pay it directly (no gateway, no fee) and staff confirm each
 * payment from the "UPI payments to check" list.
 */
export default function UpiSettingsCard({ upi, paymentMethods, onlineCheckout, onSaved, onError }) {
  const [draft, setDraft] = useState({ enabled: false, vpa: '', payeeName: '' });
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState(0);
  const [fieldError, setFieldError] = useState('');
  const [qrBusy, setQrBusy] = useState(false);
  const fileRef = useRef(null);

  // The QR saves on its own, straight after upload or removal
  const saveQr = async (qrAssetId) => {
    setQrBusy(true);
    onError?.('');
    try {
      onSaved?.(await updateAdminPreferences({ upi: { qrAssetId } }));
    } catch (err) {
      onError?.(err?.message || 'Unable to save the QR code.');
    } finally {
      setQrBusy(false);
    }
  };

  const handleQrFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setQrBusy(true);
    onError?.('');
    try {
      const asset = await uploadCafeImage(file, 'upi_qr');
      await saveQr(asset.id);
    } catch (err) {
      onError?.(err?.message || 'Unable to upload the QR code.');
      setQrBusy(false);
    }
  };

  useEffect(() => {
    if (upi) setDraft({ enabled: Boolean(upi.enabled), vpa: upi.vpa || '', payeeName: upi.payeeName || '' });
  }, [upi]);

  const dirty =
    !upi ||
    draft.enabled !== Boolean(upi.enabled) ||
    draft.vpa.trim().toLowerCase() !== (upi.vpa || '') ||
    draft.payeeName.trim() !== (upi.payeeName || '');

  const save = async (event) => {
    event.preventDefault();
    const vpa = draft.vpa.trim().toLowerCase();
    if (vpa && !VPA_PATTERN.test(vpa)) {
      setFieldError('Enter a valid UPI ID, like yourcafe@okaxis.');
      return;
    }
    if (draft.enabled && !vpa) {
      setFieldError('Add your UPI ID before turning on UPI payments.');
      return;
    }
    setFieldError('');
    setSaving(true);
    onError?.('');
    try {
      const settings = await updateAdminPreferences({
        upi: { enabled: draft.enabled, vpa, payeeName: draft.payeeName.trim() },
      });
      onSaved?.(settings);
      setSavedAt(Date.now());
    } catch (err) {
      onError?.(err?.message || 'Unable to save UPI settings.');
    } finally {
      setSaving(false);
    }
  };

  const justSaved = savedAt && Date.now() - savedAt < 4000 && !dirty;

  return (
    <form
      onSubmit={save}
      noValidate
      aria-label="UPI payments"
      className="bg-surface rounded-lg p-6 flex flex-col gap-5 max-w-[880px]"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex gap-3">
          <span className="w-9 h-9 shrink-0 rounded-full bg-secondary text-primary flex items-center justify-center">
            <Smartphone className="w-4 h-4" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1">
            <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">UPI to your own account</h2>
            <p className="font-sans text-[13px] leading-[19px] text-muted max-w-[560px]">
              Guests pay straight to your UPI ID, so the money lands in your bank at once with no fee. Your staff
              confirm each payment from <span className="font-semibold text-text">UPI payments to check</span> on
              the Live orders and waiter screens.
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={draft.enabled}
          aria-label="Take UPI payments"
          onClick={() => setDraft((d) => ({ ...d, enabled: !d.enabled }))}
          className={`relative w-11 h-6 shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
            draft.enabled ? 'bg-primary' : 'bg-border'
          }`}
        >
          <motion.span
            layout
            transition={{ type: 'spring', stiffness: 500, damping: 32 }}
            className={`absolute top-0.5 w-5 h-5 rounded-full bg-surface shadow ${draft.enabled ? 'right-0.5' : 'left-0.5'}`}
          />
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="font-sans font-semibold text-[12px] text-text">UPI ID</span>
          <input
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="yourcafe@okaxis"
            value={draft.vpa}
            onChange={(e) => {
              setDraft((d) => ({ ...d, vpa: e.target.value }));
              setFieldError('');
            }}
            aria-invalid={Boolean(fieldError)}
            className="h-11 rounded-md bg-background px-3 font-mono text-[14px] text-text placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-sans font-semibold text-[12px] text-text">Name guests see</span>
          <input
            type="text"
            maxLength={60}
            placeholder="Your cafe name"
            value={draft.payeeName}
            onChange={(e) => setDraft((d) => ({ ...d, payeeName: e.target.value }))}
            className="h-11 rounded-md bg-background px-3 font-sans text-[14px] text-text placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </label>
      </div>
      {fieldError && <p role="alert" className="font-sans text-[12px] text-danger -mt-2">{fieldError}</p>}

      <div className="flex flex-col sm:flex-row gap-4 rounded-md bg-background p-4">
        <div className="w-28 h-28 shrink-0 rounded-md bg-surface border border-dashed border-border flex items-center justify-center overflow-hidden">
          {upi?.qrUrl ? (
            <img src={resolveServerAssetUrl(upi.qrUrl)} alt="Your UPI QR code" className="w-full h-full object-contain" />
          ) : (
            <ImagePlus className="w-6 h-6 text-muted" aria-hidden="true" />
          )}
        </div>
        <div className="flex flex-col gap-2 min-w-0">
          <span className="font-sans font-semibold text-[13px] text-text">Your payment QR (recommended)</span>
          <p className="font-sans text-[12px] leading-[18px] text-muted">
            Upload the QR from your UPI app (PhonePe, Google Pay, Paytm or your bank). Guests scan it and type the
            amount themselves. This works even when a UPI app refuses the one-tap payment with “limit exceeded”.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              aria-label="Upload UPI QR code"
              onChange={handleQrFile}
              className="hidden"
            />
            <button
              type="button"
              disabled={qrBusy}
              onClick={() => fileRef.current?.click()}
              className="h-9 px-4 rounded-full border border-border bg-surface font-sans font-semibold text-[12px] text-primary inline-flex items-center gap-1.5 hover:bg-secondary disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {qrBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
              {upi?.qrUrl ? 'Replace QR' : 'Upload QR'}
            </button>
            {upi?.qrUrl && (
              <button
                type="button"
                disabled={qrBusy}
                onClick={() => saveQr(null)}
                className="h-9 px-4 rounded-full font-sans font-semibold text-[12px] text-danger inline-flex items-center gap-1.5 hover:bg-secondary disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Trash2 className="w-3.5 h-3.5" /> Remove
              </button>
            )}
          </div>
        </div>
      </div>

      <ul className="flex flex-col gap-1.5 font-sans text-[12px] leading-[18px] text-muted list-disc pl-5">
        <li>
          If guests see <span className="font-semibold text-text">“limit exceeded”</span> in GPay or PhonePe: UPI apps block
          one-tap payments with a filled-in amount to a <span className="font-semibold text-text">personal</span> UPI ID.
          Use a business UPI ID (PhonePe Business, Paytm for Business, Google Pay for Business) for one-tap payments, and
          upload your QR above. Guests can always pay by scanning it or by typing your UPI ID.
        </li>
        {onlineCheckout && <li>When this is on, guests pay online by UPI instead of the card checkout.</li>}
        <li>UPI orders go to the kitchen straight away, like counter orders. Guests tap “I’ve paid” and may add the 12-digit UPI reference; staff match each payment by reference, or by amount, time and the table/order note.</li>
        {paymentMethods === 'counter' && (
          <li className="text-text font-semibold">“Counter only” is selected above, so guests will not see UPI until you choose an option with {onlineCheckout ? 'online payment' : 'UPI'}.</li>
        )}
      </ul>

      <div className="flex items-center gap-3">
        <motion.button
          type="submit"
          disabled={saving || !dirty}
          whileTap={{ scale: saving || !dirty ? 1 : 0.98 }}
          className="h-10 px-5 rounded-full bg-primary text-surface font-sans font-semibold text-[13px] inline-flex items-center gap-2 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          {saving && <Loader2 className="w-4 h-4 animate-spin" />}
          Save UPI settings
        </motion.button>
        {justSaved ? (
          <span role="status" className="inline-flex items-center gap-1 font-sans text-[12px] text-success">
            <Check className="w-3.5 h-3.5" /> Saved
          </span>
        ) : null}
      </div>
    </form>
  );
}
