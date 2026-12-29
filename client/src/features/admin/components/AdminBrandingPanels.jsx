import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, ImagePlus, MessageCircle, RefreshCw, Smartphone, Trash2 } from 'lucide-react';
import {
  getAdminLoyaltyMembers,
  updateAdminBranding,
  updateAdminLoyaltySettings,
  updateAdminNotificationSettings,
} from '../../../services/adminService';
import { THEMES, applyThemeToDocument, buildCustomTheme, contrastRatio, resolveGuestThemeColors, resolveThemeColors, themeToCssVars } from '../../../theme/themes';
import { uploadCafeImage } from '../../../utils/imageUpload';
import { resolveServerAssetUrl } from '../../../services/apiClient';
import { LANGUAGES } from '../../../i18n/I18nProvider';
import { useAuth } from '../../../context/AuthContext';
import WhatsappConnection from './WhatsappConnection';

export { BRANDING_EVENT } from '../../../theme/useCafeTheme.js';
import { publishBrandingUpdate } from '../../../theme/useCafeTheme.js';

const card = 'bg-surface rounded-lg p-6 flex flex-col gap-4';
const h2 = 'font-heading font-semibold text-[16px] leading-[24px] text-text';
const ownerBadge = (
  <span className="font-sans text-[11px] text-muted bg-background px-2 py-0.5 rounded-sm">Owner-only edits</span>
);

function SavedTick({ show }) {
  if (!show) return null;
  return (
    <motion.span
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className="inline-flex items-center gap-1 font-sans text-[12px] font-semibold text-success"
    >
      <Check className="w-3.5 h-3.5" /> Saved
    </motion.span>
  );
}

function useSavedFlash() {
  const [saved, setSaved] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [
    saved,
    () => {
      setSaved(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setSaved(false), 2000);
    },
  ];
}

/** A small, faithful mock of the guest menu so owners see their palette before saving. */
function GuestPreview({ colors, logoUrl, cafeName }) {
  const initials = String(cafeName || 'OR')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
  return (
    <div
      style={themeToCssVars(colors)}
      className="w-[260px] shrink-0 rounded-[28px] p-2 bg-text/90 shadow-xl"
      aria-label="Guest site preview"
    >
      <div className="rounded-[22px] overflow-hidden bg-background">
        <div className="px-4 pt-4 pb-3 flex items-center gap-2.5">
          {logoUrl ? (
            <img src={resolveServerAssetUrl(logoUrl)} alt="" className="w-9 h-9 rounded-md object-contain bg-surface" />
          ) : (
            <span className="w-9 h-9 rounded-md bg-primary text-surface font-display font-semibold text-[14px] flex items-center justify-center">
              {initials}
            </span>
          )}
          <div className="min-w-0">
            <p className="font-sans font-semibold text-[15px] leading-[19px] text-text truncate">{cafeName || 'Your cafe'}</p>
            <p className="font-sans text-[11px] text-muted">Table 4</p>
          </div>
        </div>
        <div className="px-4 flex flex-col gap-2.5 pb-4">
          <p className="font-sans font-semibold text-[19px] tracking-[-0.03em] text-text">
            Good food, <span className="text-muted/80">made fresh</span>
          </p>
          <div className="flex gap-1.5">
            <span className="px-3 py-1 rounded-full bg-primary text-surface font-sans text-[11px] font-semibold">All</span>
            <span className="px-3 py-1 rounded-full bg-surface text-text font-sans text-[11px]">Coffee</span>
            <span className="px-3 py-1 rounded-full bg-surface text-text font-sans text-[11px]">Bakes</span>
          </div>
          <div className="rounded-lg bg-secondary px-3 py-2.5">
            <p className="font-sans text-[10px] uppercase tracking-[0.12em] text-mocha-deep font-semibold">Today’s special</p>
            <p className="font-sans font-semibold text-[14px] text-primary">Cardamom bun</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {['Masala chai', 'Paneer toastie'].map((name, i) => (
              <div key={name} className="rounded-lg bg-surface p-2.5 flex flex-col gap-1 shadow-card">
                <span className="w-14 h-14 mx-auto mb-1 rounded-full bg-mocha/30" />
                <p className="font-sans font-semibold text-[12px] text-text truncate">{name}</p>
                <div className="flex items-center justify-between">
                  <p className="font-sans text-[11px] text-text">₹{i ? 220 : 90}</p>
                  <span className="w-6 h-6 rounded-full bg-primary text-surface font-sans text-[13px] leading-6 text-center">+</span>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-1 h-9 rounded-full bg-primary text-surface font-sans font-semibold text-[12px] flex items-center justify-center">
            View cart · ₹310
          </div>
        </div>
      </div>
    </div>
  );
}

export function BrandingPanel({ branding, cafeName, isOwner, onSaved, onDraftChange, onError }) {
  const { user } = useAuth();
  const [themeId, setThemeId] = useState(branding?.themeId || 'roastery');
  const [primary, setPrimary] = useState(branding?.customColors?.primary || '#6B3E26');
  const [accent, setAccent] = useState(branding?.customColors?.accent || '#D9A441');
  const [defaultLanguage, setDefaultLanguage] = useState(branding?.defaultLanguage || 'en');
  const [logoUrl, setLogoUrl] = useState(branding?.logoUrl || '');
  const [busy, setBusy] = useState('');
  const [saved, flashSaved] = useSavedFlash();
  const fileRef = useRef(null);
  const onDraftChangeRef = useRef(onDraftChange);
  onDraftChangeRef.current = onDraftChange;

  // Settings refresh in the background on live events; only reset the form when saved values change
  const brandingKey = JSON.stringify(branding || {});
  useEffect(() => {
    setThemeId(branding?.themeId || 'roastery');
    if (branding?.customColors?.primary) setPrimary(branding.customColors.primary);
    if (branding?.customColors?.accent) setAccent(branding.customColors.accent);
    setDefaultLanguage(branding?.defaultLanguage || 'en');
    setLogoUrl(branding?.logoUrl || '');
  }, [brandingKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    onDraftChangeRef.current?.({
      themeId,
      defaultLanguage,
      ...(themeId === 'custom' ? { customColors: { primary, accent } } : {}),
    });
  }, [themeId, primary, accent, defaultLanguage]);

  const previewColors = useMemo(
    () => resolveGuestThemeColors({ themeId, customColors: { primary, accent } }),
    [themeId, primary, accent]
  );
  const customAdjusted = themeId === 'custom' && previewColors.primary.toUpperCase() !== String(primary).toUpperCase();

  // Live-preview unsaved custom colour tweaks on the page, restoring saved branding on unmount
  useEffect(() => {
    if (!isOwner || themeId !== 'custom') return undefined;
    applyThemeToDocument(previewColors);
    return () => {
      if (branding) {
        applyThemeToDocument(resolveThemeColors(branding));
      }
    };
  }, [isOwner, themeId, previewColors, branding]);

  const publish = (next) => {
    onSaved?.(next);
    publishBrandingUpdate(next, {
      cafeId: user?.cafe?.id || user?.cafeId || '',
      cafeSlug: user?.cafe?.slug || '',
    });
    flashSaved();
  };

  const save = async (overrides = {}) => {
    const targetThemeId = overrides.themeId ?? themeId;
    const targetLanguage = overrides.defaultLanguage ?? defaultLanguage;
    const targetPrimary = overrides.primary ?? primary;
    const targetAccent = overrides.accent ?? accent;

    setBusy('theme');
    try {
      const body = { themeId: targetThemeId, defaultLanguage: targetLanguage };
      if (targetThemeId === 'custom') body.customColors = { primary: targetPrimary, accent: targetAccent };
      publish(await updateAdminBranding(body));
    } catch (err) {
      onError?.(err?.message || 'Unable to save the theme.');
    } finally {
      setBusy('');
    }
  };

  const handleSelectTheme = (nextThemeId) => {
    setThemeId(nextThemeId);
    if (!isOwner || busy) return;
    if (nextThemeId !== 'custom') {
      save({ themeId: nextThemeId });
    }
  };

  const uploadLogo = async (file) => {
    if (!file) return;
    setBusy('logo');
    try {
      const asset = await uploadCafeImage(file, 'logo');
      const next = await updateAdminBranding({ logoAssetId: asset.id });
      setLogoUrl(next?.logoUrl || asset.url);
      publish(next);
    } catch (err) {
      onError?.(err?.message || 'Unable to upload the logo.');
    } finally {
      setBusy('');
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const removeLogo = async () => {
    setBusy('logo');
    try {
      const next = await updateAdminBranding({ logoAssetId: null });
      setLogoUrl('');
      publish(next);
    } catch (err) {
      onError?.(err?.message || 'Unable to remove the logo.');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="w-full grid grid-cols-1 xl:grid-cols-[1fr_auto] gap-6 items-start">
      <div className="flex flex-col gap-6 min-w-0">
        <section className={card} aria-label="Logo">
          <div className="flex items-center justify-between gap-2">
            <h2 className={h2}>Logo</h2>
            {!isOwner && ownerBadge}
          </div>
          <div className="flex items-center gap-4">
            <div className="relative w-20 h-20 rounded-md bg-background flex items-center justify-center overflow-hidden ring-1 ring-border">
              {logoUrl ? (
                <img src={resolveServerAssetUrl(logoUrl)} alt="Cafe logo" className="w-full h-full object-contain" />
              ) : (
                <span className="font-sans text-[11px] text-muted text-center px-2">No logo yet</span>
              )}
              {busy === 'logo' && (
                <span className="absolute inset-0 bg-text/45 flex items-center justify-center text-surface">
                  <RefreshCw className="w-5 h-5 animate-spin" />
                </span>
              )}
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!isOwner || Boolean(busy)}
                  onClick={() => fileRef.current?.click()}
                  className="h-10 px-4 rounded-md bg-primary text-surface font-sans font-semibold text-[13px] inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <ImagePlus className="w-4 h-4" />
                  {logoUrl ? 'Replace logo' : 'Upload logo'}
                </button>
                {logoUrl && (
                  <button
                    type="button"
                    disabled={!isOwner || Boolean(busy)}
                    onClick={removeLogo}
                    className="h-10 px-3 rounded-md bg-background text-danger font-sans font-semibold text-[13px] inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4" />
                    Remove
                  </button>
                )}
              </div>
              <p className="font-sans text-[12px] leading-[18px] text-muted max-w-[360px]">
                Square PNG with a transparent background works best. It appears in the guest site’s top bar,
                the welcome screen and your dashboard sidebar.
              </p>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/webp,image/jpeg"
              className="sr-only"
              tabIndex={-1}
              aria-label="Upload logo"
              onChange={(e) => uploadLogo(e.target.files?.[0])}
            />
          </div>
        </section>

        <section className={card} aria-label="Guest site theme">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className={h2}>Guest site colours</h2>
              <p className="font-sans text-[12px] text-muted">Pick a palette that matches your logo and space. Every palette passes text-contrast checks.</p>
            </div>
            {!isOwner && ownerBadge}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" role="radiogroup" aria-label="Theme">
            {[
              ...THEMES.map((th) => ({ ...th, colors: resolveGuestThemeColors({ themeId: th.id }) })),
              { id: 'custom', name: 'Your brand colours', inspiration: 'Use the exact colours from your logo', colors: buildCustomTheme({ primary, accent }) },
            ].map((th) => {
              const active = themeId === th.id;
              return (
                <button
                  key={th.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={!isOwner || busy === 'logo'}
                  onClick={() => handleSelectTheme(th.id)}
                  className={`relative text-left rounded-md p-3 flex flex-col gap-2 transition-shadow disabled:cursor-not-allowed ${
                    active ? 'ring-2 ring-primary bg-secondary/40' : 'ring-1 ring-border hover:ring-muted'
                  }`}
                >
                  <span className="flex h-8 rounded-sm overflow-hidden" aria-hidden="true">
                    {['background', 'secondary', 'accent', 'primary'].map((k) => (
                      <span key={k} className="flex-1" style={{ backgroundColor: th.colors[k] }} />
                    ))}
                  </span>
                  <span className="font-sans font-semibold text-[13px] text-text">{th.name}</span>
                  <span className="font-sans text-[11px] leading-[15px] text-muted">{th.inspiration}</span>
                  {active && (
                    <motion.span
                      layoutId="theme-check"
                      className="absolute top-2 right-2 w-5 h-5 rounded-full bg-primary text-surface flex items-center justify-center"
                    >
                      <Check className="w-3 h-3" />
                    </motion.span>
                  )}
                </button>
              );
            })}
          </div>

          {themeId === 'custom' && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                ['Main brand colour', primary, setPrimary, 'Buttons, headings and the top of the welcome screen'],
                ['Accent colour', accent, setAccent, 'Badges, highlights and soft backgrounds'],
              ].map(([label, value, setter, hint]) => (
                <label key={label} className="bg-background rounded-md p-3 flex items-center gap-3">
                  <input
                    type="color"
                    value={value}
                    disabled={!isOwner}
                    onChange={(e) => setter(e.target.value.toUpperCase())}
                    className="w-11 h-11 rounded-md border-0 bg-transparent cursor-pointer"
                  />
                  <span className="flex flex-col min-w-0">
                    <span className="font-sans font-semibold text-[13px] text-text">{label}</span>
                    <span className="font-sans text-[11px] text-muted">{hint}</span>
                    <input
                      value={value}
                      disabled={!isOwner}
                      onChange={(e) => setter(e.target.value)}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (/^#?[0-9a-f]{6}$/i.test(v)) setter(`#${v.replace('#', '').toUpperCase()}`);
                      }}
                      aria-label={`${label} hex code`}
                      className="mt-1 w-[100px] bg-surface rounded-sm px-2 py-1 font-mono text-[12px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </span>
                </label>
              ))}
              <p className="sm:col-span-2 font-sans text-[12px] leading-[18px] text-muted">
                {customAdjusted
                  ? `Your main colour is a little light for white text (contrast ${contrastRatio(primary, '#FFFFFF').toFixed(1)}:1), so buttons use a deeper shade of it (${previewColors.primary}).`
                  : `Text on your main colour has a contrast of ${contrastRatio(previewColors.primary, '#FFFFFF').toFixed(1)}:1 — easy to read.`}
              </p>
            </motion.div>
          )}

          <label className="bg-background rounded-md p-4 flex flex-col gap-1 max-w-[320px]">
            <span className="font-sans text-[12px] text-muted">Default language for guests</span>
            <select
              value={defaultLanguage}
              disabled={!isOwner}
              onChange={(e) => setDefaultLanguage(e.target.value)}
              className="bg-transparent font-sans text-[14px] text-text focus:outline-none"
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
            <span className="font-sans text-[11px] text-muted">Guests can still switch language from the top bar.</span>
          </label>

          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={!isOwner || Boolean(busy)}
              onClick={() => save()}
              className="h-10 px-5 rounded-md bg-primary text-surface font-sans font-semibold text-[13px] inline-flex items-center gap-2 disabled:opacity-50"
            >
              {busy === 'theme' && <RefreshCw className="w-4 h-4 animate-spin" />}
              Save theme
            </button>
            <SavedTick show={saved} />
          </div>
        </section>
      </div>

      <div className="xl:sticky xl:top-6 flex flex-col items-center gap-2">
        <GuestPreview colors={previewColors} logoUrl={logoUrl} cafeName={cafeName} />
        <span className="font-sans text-[11px] text-muted">Live preview of the guest menu</span>
      </div>
    </div>
  );
}

export function LoyaltyPanel({ loyalty, isOwner, onSaved, onError }) {
  const [draft, setDraft] = useState({
    enabled: false,
    pointsPer100Rupees: 5,
    minRedeemPoints: 50,
    maxRedeemPercent: 20,
    ...(loyalty || {}),
  });
  const [busy, setBusy] = useState(false);
  const [saved, flashSaved] = useSavedFlash();
  const [members, setMembers] = useState({ total: 0, members: [] });

  const loyaltyKey = JSON.stringify(loyalty || {});
  useEffect(() => {
    if (loyalty) setDraft((prev) => ({ ...prev, ...loyalty }));
  }, [loyaltyKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    getAdminLoyaltyMembers({ limit: 20 })
      .then(setMembers)
      .catch(() => {});
  }, []);

  const save = async (patch) => {
    setBusy(true);
    try {
      const body = patch || {
        enabled: draft.enabled,
        pointsPer100Rupees: Number(draft.pointsPer100Rupees),
        minRedeemPoints: Number(draft.minRedeemPoints),
        maxRedeemPercent: Number(draft.maxRedeemPercent),
      };
      const settings = await updateAdminLoyaltySettings(body);
      onSaved?.(settings);
      flashSaved();
    } catch (err) {
      onError?.(err?.message || 'Unable to save loyalty settings.');
    } finally {
      setBusy(false);
    }
  };

  const exampleBill = 500;
  const earned = Math.floor(exampleBill * (Number(draft.pointsPer100Rupees) || 0) / 100);

  return (
    <div className="w-full grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
      <section className={card} aria-label="Loyalty programme">
        <div className="flex items-center justify-between gap-2">
          <h2 className={h2}>Loyalty points</h2>
          {!isOwner && ownerBadge}
        </div>
        <button
          type="button"
          disabled={!isOwner || busy}
          aria-pressed={draft.enabled}
          onClick={() => {
            const enabled = !draft.enabled;
            setDraft((d) => ({ ...d, enabled }));
            save({ enabled });
          }}
          className="bg-background rounded-md p-4 flex items-center justify-between text-left disabled:opacity-70"
        >
          <span>
            <span className="block font-sans font-semibold text-[14px] text-text">Reward returning guests</span>
            <span className="block font-sans text-[12px] text-muted">
              Guests add their mobile number at checkout and earn points once the order is served. 1 point = ₹1 off.
            </span>
          </span>
          <span className={`ml-3 px-3 py-1 rounded-sm font-sans text-[12px] ${draft.enabled ? 'bg-secondary text-primary' : 'bg-surface text-muted ring-1 ring-border'}`}>
            {draft.enabled ? 'On' : 'Off'}
          </span>
        </button>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[
            ['pointsPer100Rupees', 'Points per ₹100 spent', 1, 100],
            ['minRedeemPoints', 'Minimum points to redeem', 1, 100000],
            ['maxRedeemPercent', 'Max % of a bill paid with points', 1, 100],
          ].map(([key, label, min, max]) => (
            <label key={key} className="bg-background rounded-md p-3 flex flex-col gap-1">
              <span className="font-sans text-[11px] leading-[15px] text-muted">{label}</span>
              <input
                type="number"
                min={min}
                max={max}
                step="1"
                disabled={!isOwner}
                value={draft[key]}
                onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
                className="bg-transparent font-sans text-[15px] font-semibold text-text focus:outline-none"
              />
            </label>
          ))}
        </div>
        <p className="font-sans text-[12px] text-muted">
          Example: a ₹{exampleBill} bill earns {earned} points. Guests confirm their number with a one-time code before spending points.
        </p>
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={!isOwner || busy}
            onClick={() => save()}
            className="h-10 px-5 rounded-md bg-primary text-surface font-sans font-semibold text-[13px] inline-flex items-center gap-2 disabled:opacity-50"
          >
            {busy && <RefreshCw className="w-4 h-4 animate-spin" />}
            Save loyalty settings
          </button>
          <SavedTick show={saved} />
        </div>
      </section>

      <section className={card} aria-label="Loyalty members">
        <div className="flex items-center justify-between">
          <h2 className={h2}>Members</h2>
          <span className="font-sans text-[12px] text-muted">{members.total} total</span>
        </div>
        {members.members.length === 0 ? (
          <p className="font-sans text-[13px] text-muted">No members yet. They appear after their first served order.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full font-sans text-[13px]">
              <thead>
                <tr className="text-left text-muted text-[12px]">
                  <th className="py-2 font-normal">Phone</th>
                  <th className="py-2 font-normal text-right">Balance</th>
                  <th className="py-2 font-normal text-right">Earned</th>
                  <th className="py-2 font-normal text-right">Visits</th>
                </tr>
              </thead>
              <tbody>
                {members.members.map((m) => (
                  <tr key={m.id} className="border-t border-border">
                    <td className="py-2 text-text tabular">{m.phoneMasked}</td>
                    <td className="py-2 text-right text-text font-semibold tabular">{m.pointsBalance}</td>
                    <td className="py-2 text-right text-muted tabular">{m.lifetimePoints}</td>
                    <td className="py-2 text-right text-muted tabular">{m.visits}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="font-sans text-[11px] text-muted">Only the last four digits are shown to staff.</p>
      </section>
    </div>
  );
}

export function GuestMessagesPanel({ notifications, isOwner, onSaved, onError }) {
  const [busy, setBusy] = useState('');
  const [whatsapp, setWhatsapp] = useState(null);

  const whatsappSoon = !notifications?.whatsappAvailable;

  const toggle = async (key) => {
    setBusy(key);
    try {
      const settings = await updateAdminNotificationSettings({ [key]: !notifications?.[key] });
      onSaved?.(settings);
    } catch (err) {
      onError?.(err?.message || 'Unable to update guest messages.');
    } finally {
      setBusy('');
    }
  };

  const rows = [
    ['whatsappEnabled', 'WhatsApp updates', MessageCircle, whatsapp?.connected ? whatsapp.ready : notifications?.whatsappConfigured],
    ['smsEnabled', 'SMS updates', Smartphone, notifications?.smsConfigured],
  ];

  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-sans font-semibold text-[14px] text-text">Guest order updates</h3>
      <p className="font-sans text-[12px] leading-[18px] text-muted">
        Guests who leave their number can get a message when the order is received, ready, or can’t be made.
      </p>
      {rows.map(([key, label, Icon, configured]) => {
        const soon = key === 'whatsappEnabled' && whatsappSoon;
        const on = !soon && Boolean(notifications?.[key]);
        return (
          <button
            key={key}
            type="button"
            disabled={soon || !isOwner || Boolean(busy)}
            aria-pressed={soon ? undefined : on}
            onClick={() => toggle(key)}
            className="bg-background rounded-md p-4 flex items-center justify-between gap-3 text-left disabled:opacity-70"
          >
            <span className="flex items-start gap-3">
              <Icon className="w-5 h-5 text-primary mt-0.5" />
              <span>
                <span className="block font-sans font-semibold text-[14px] text-text">{label}</span>
                <span className={`block font-sans text-[12px] ${configured ? 'text-success' : 'text-muted'}`}>
                  {soon
                    ? 'Order updates from your cafe’s own WhatsApp number.'
                    : configured
                    ? 'Ready to send'
                    : key === 'whatsappEnabled'
                      ? whatsapp?.connected
                        ? 'Not ready yet, see below. Until then guests are not offered WhatsApp.'
                        : 'Fill in your WhatsApp details below first. Until then nothing is sent.'
                      : 'SMS is not available yet. Nothing is sent.'}
                </span>
              </span>
            </span>
            <span className={`px-3 py-1 rounded-sm font-sans text-[12px] shrink-0 ${on ? 'bg-secondary text-primary' : 'bg-surface text-muted ring-1 ring-border'}`}>
              {soon ? 'Coming soon' : busy === key ? '…' : on ? 'On' : 'Off'}
            </span>
          </button>
        );
      })}
      {!whatsappSoon && <WhatsappConnection connection={whatsapp} isOwner={isOwner} onChange={setWhatsapp} />}
    </div>
  );
}
