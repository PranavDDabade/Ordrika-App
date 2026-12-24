import { useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ImagePlus, RefreshCw } from 'lucide-react';
import { uploadCafeImage } from '../../../utils/imageUpload.js';
import { resolveMenuImage } from '../../../utils/menuImageResolver.js';

/**
 * Dish photo field: upload a real photo (resized in the browser, stored by the API)
 * or pick one of the sample images.
 */
export default function DishPhotoPicker({ value, onChange, presets = [], disabled = false, onBusyChange }) {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const setBusyState = (v) => {
    setBusy(v);
    onBusyChange?.(v);
  };

  const handleFile = async (file) => {
    if (!file) return;
    setError('');
    setBusyState(true);
    try {
      const asset = await uploadCafeImage(file, 'menu');
      if (asset?.url) onChange(asset.url);
    } catch (err) {
      setError(err?.message || 'Could not upload that photo.');
    } finally {
      setBusyState(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <span className="font-sans text-[12px] text-muted">Dish photo</span>
      <div className="flex gap-3 items-stretch">
        <div className="relative w-[112px] h-[84px] shrink-0 rounded-md overflow-hidden bg-background">
          {value ? (
            <motion.img
              key={value}
              initial={{ opacity: 0, scale: 1.04 }}
              animate={{ opacity: 1, scale: 1 }}
              src={resolveMenuImage(value)}
              alt="Dish preview"
              className="w-full h-full object-cover"
            />
          ) : (
            <span className="w-full h-full flex items-center justify-center font-sans text-[11px] text-muted">No photo</span>
          )}
          {busy && (
            <span className="absolute inset-0 bg-text/45 flex items-center justify-center text-surface">
              <RefreshCw className="w-5 h-5 animate-spin" />
            </span>
          )}
        </div>
        <div className="flex-1 min-w-0 flex flex-col gap-2">
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => inputRef.current?.click()}
            className="h-10 px-3 rounded-md bg-primary text-surface font-sans font-semibold text-[13px] inline-flex items-center justify-center gap-2 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            <ImagePlus className="w-4 h-4" />
            {busy ? 'Uploading…' : value && !presets.some((p) => p.value === value) ? 'Replace photo' : 'Upload photo'}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            tabIndex={-1}
            aria-label="Upload dish photo"
            onChange={(e) => handleFile(e.target.files?.[0])}
          />
          {presets.length > 0 && (
            <div className="flex flex-wrap gap-1.5" aria-label="Sample photos">
              {presets.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  disabled={disabled || busy}
                  onClick={() => onChange(p.value)}
                  className={`px-2 py-1 rounded-sm font-sans text-[11px] transition-colors ${
                    value === p.value ? 'bg-secondary text-primary font-semibold' : 'bg-background text-muted hover:text-text'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <p className="font-sans text-[11px] text-muted">JPG, PNG or WebP. Large photos are resized automatically.</p>
      {error && (
        <p role="alert" className="font-sans text-[12px] text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
