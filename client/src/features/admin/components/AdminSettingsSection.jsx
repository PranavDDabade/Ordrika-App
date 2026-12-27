import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { RefreshCw, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import PageHeader from './PageHeader';
import {
  getAdminSettings,
  updateAdminBranding,
  updateAdminBusinessHours,
  updateAdminPreferences,
  updateAdminProfileSettings,
  updateAdminTaxSettings,
} from '../../../services/adminService';
import { useAuth } from '../../../context/AuthContext';
import PaymentOptionsCard from './PaymentOptionsCard';
import UpiSettingsCard from './UpiSettingsCard';
import { BrandingPanel, GuestMessagesPanel, LoyaltyPanel } from './AdminBrandingPanels';
import { publishBrandingUpdate } from '../../../theme/useCafeTheme.js';

const SETTINGS_TABS = [
  { id: 'cafe-profile', label: 'Cafe profile' },
  { id: 'ordering', label: 'Ordering' },
  { id: 'branding', label: 'Brand & theme' },
  { id: 'loyalty', label: 'Loyalty' },
  { id: 'payments', label: 'Payments & tax' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'billing', label: 'Billing' },
];

const TIMEZONE_OPTIONS = [
  'Asia/Kolkata',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/London',
  'UTC',
];

const ORDERING_PREFERENCE_DEFS = [
  {
    key: 'acceptNewOrders',
    title: 'Accept new orders',
    onText: 'On · Guests can submit new table orders',
    offText: 'Off · Ordering temporarily paused',
  },
  {
    key: 'acceptOrdersOutsideHours',
    title: 'Orders outside business hours',
    onText: 'On · Guests can order at any time',
    offText: 'Off · Ordering stops when the cafe is closed',
  },
  {
    key: 'tableService',
    title: 'Table service',
    onText: 'On · Deliver orders directly to tables',
    offText: 'Off · Counter pickup only',
  },
  {
    key: 'guestCheckout',
    title: 'Guest checkout',
    onText: 'On · No customer account required',
    offText: 'Off · Customer contact details required',
  },
  {
    key: 'requireCustomerDetails',
    title: 'Require guest name',
    onText: 'On · Guests enter their name before checkout',
    offText: 'Off · Optional guest name',
  },
  {
    key: 'kitchenAutoAccept',
    title: 'Kitchen auto-accept',
    onText: 'On · Paid/counter orders move straight to accepted',
    offText: 'Off · Kitchen staff review new orders first',
  },
];

export default function AdminSettingsSection({ realtimeTick = 0 }) {
  const { user, refreshUser } = useAuth();
  const isOwner = user?.role === 'owner';

  const [activeTab, setActiveTab] = useState('cafe-profile');
  const [profile, setProfile] = useState({
    name: '',
    slug: '',
    publicUrl: '',
    contactEmail: '',
    phone: '',
    gstin: '',
    location: '',
    address: '',
    timezone: 'Asia/Kolkata',
    resolvedTimezone: 'Asia/Kolkata',
    wifiName: '',
    openUntilLabel: '',
  });
  const [hours, setHours] = useState({ weekday: '', weekend: '' });
  const [preferences, setPreferences] = useState({
    acceptNewOrders: true,
    acceptOrdersOutsideHours: false,
    tableService: true,
    guestCheckout: true,
    requireCustomerDetails: false,
    payBeforeCooking: false,
    paymentMethods: 'both',
    kitchenAutoAccept: false,
    soundAlerts: true,
    dailySummary: true,
  });
  const [branding, setBranding] = useState(null);
  const [loyalty, setLoyalty] = useState(null);
  const [notifications, setNotifications] = useState(null);
  const [upi, setUpi] = useState(null);
  const [taxRatePercent, setTaxRatePercent] = useState('0.00');

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const [isHoursOpen, setIsHoursOpen] = useState(false);
  const [hoursDraft, setHoursDraft] = useState({ weekday: '', weekend: '' });
  const brandingDraftRef = useRef(null);

  const applySettingsPayload = useCallback((settings) => {
    if (!settings) return;
    setProfile((prev) => ({ ...prev, ...(settings.profile || {}) }));
    setHours(settings.businessHours || { weekday: '', weekend: '' });
    setPreferences((prev) => ({ ...prev, ...(settings.preferences || {}) }));
    const bps = Number(settings.taxRateBps || 0);
    setTaxRatePercent((bps / 100).toFixed(2));
    if (settings.branding) setBranding(settings.branding);
    if (settings.loyalty) setLoyalty(settings.loyalty);
    if (settings.notifications) setNotifications(settings.notifications);
    if (settings.upi) setUpi(settings.upi);
  }, []);

  const loadSettings = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) {
        setIsLoading(true);
      }
      setError('');
      try {
        const settings = await getAdminSettings();
        applySettingsPayload(settings);
      } catch (err) {
        setError(err?.message || 'Unable to load cafe settings.');
      } finally {
        setIsLoading(false);
      }
    },
    [applySettingsPayload]
  );

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    if (realtimeTick > 0) {
      loadSettings({ silent: true });
    }
  }, [realtimeTick, loadSettings]);

  const handleSaveAll = async () => {
    if (isSaving) return false;
    setIsSaving(true);
    setActionError('');
    try {
      let latestSettings = null;
      if (isOwner) {
        latestSettings = await updateAdminProfileSettings({
          name: profile.name,
          publicUrl: profile.publicUrl,
          contactEmail: profile.contactEmail,
          phone: profile.phone,
          gstin: profile.gstin,
          location: profile.location,
          address: profile.address,
          timezone: profile.timezone,
          wifiName: profile.wifiName,
          openUntilLabel: profile.openUntilLabel,
        });

        const parsedPercent = Number(taxRatePercent);
        if (!Number.isFinite(parsedPercent) || parsedPercent < 0 || parsedPercent > 50) {
          throw new Error('Tax rate must be between 0% and 50%.');
        }
        const nextTaxBps = Math.round(parsedPercent * 100);
        latestSettings = await updateAdminTaxSettings(nextTaxBps);

        if (activeTab === 'branding' && brandingDraftRef.current) {
          const savedBranding = await updateAdminBranding(brandingDraftRef.current);
          if (savedBranding) {
            setBranding(savedBranding);
            publishBrandingUpdate(savedBranding, {
              cafeId: user?.cafe?.id || user?.cafeId || '',
              cafeSlug: user?.cafe?.slug || '',
            });
          }
        }
      }

      latestSettings = await updateAdminPreferences({
        acceptNewOrders: Boolean(preferences.acceptNewOrders),
        acceptOrdersOutsideHours: Boolean(preferences.acceptOrdersOutsideHours),
        tableService: Boolean(preferences.tableService),
        guestCheckout: Boolean(preferences.guestCheckout),
        requireCustomerDetails: Boolean(preferences.requireCustomerDetails),
        payBeforeCooking: Boolean(preferences.payBeforeCooking),
        paymentMethods: preferences.paymentMethods || 'both',
        kitchenAutoAccept: Boolean(preferences.kitchenAutoAccept),
        soundAlerts: Boolean(preferences.soundAlerts),
        dailySummary: Boolean(preferences.dailySummary),
      });

      applySettingsPayload(latestSettings);
      if (isOwner && typeof refreshUser === 'function') {
        await refreshUser().catch(() => {});
      }
      return true;
    } catch (err) {
      setActionError(err?.message || 'Unable to save cafe settings.');
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handleTogglePreference = async (key) => {
    if (isSaving) return;
    const nextValue = !preferences[key];
    setPreferences((prev) => ({ ...prev, [key]: nextValue }));
    setActionError('');
    try {
      const updated = await updateAdminPreferences({ [key]: nextValue });
      applySettingsPayload(updated);
    } catch (err) {
      setPreferences((prev) => ({ ...prev, [key]: !nextValue }));
      setActionError(err?.message || 'Unable to update preference.');
    }
  };

  const handleChangePayment = async (change) => {
    if (isSaving) return;
    const before = preferences;
    setPreferences((prev) => ({ ...prev, ...change }));
    setActionError('');
    try {
      applySettingsPayload(await updateAdminPreferences(change));
    } catch (err) {
      setPreferences(before);
      setActionError(err?.message || 'Unable to update payment options.');
    }
  };

  const handleSaveHours = async (event) => {
    event.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    setActionError('');
    try {
      const updated = await updateAdminBusinessHours({
        weekday: hoursDraft.weekday.trim(),
        weekend: hoursDraft.weekend.trim(),
      });
      applySettingsPayload(updated);
      setIsHoursOpen(false);
    } catch (err) {
      setActionError(err?.message || 'Unable to update business hours.');
    } finally {
      setIsSaving(false);
    }
  };

  const timezoneOptions = TIMEZONE_OPTIONS.includes(profile.timezone)
    ? TIMEZONE_OPTIONS
    : [profile.timezone, ...TIMEZONE_OPTIONS].filter(Boolean);

  return (
    <>
      <PageHeader
        title="Settings"
        subtitle="The details that make your cafe feel like you."
        actionLabel={isSaving ? 'Saving...' : 'Save changes'}
        feedbackLabel="Changes saved"
        disabled={isLoading || isSaving}
        onAction={handleSaveAll}
      />

      <div
        role="tablist"
        aria-label="Settings sections"
        className="w-full flex flex-wrap items-center gap-3 sm:gap-4"
      >
        {SETTINGS_TABS.map((tab) => {
          const isActive = tab.id === activeTab;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1 rounded-sm font-sans font-normal text-[12px] leading-[18px] whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                isActive ? 'bg-secondary text-primary' : 'text-muted hover:text-text'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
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
              onClick={() => loadSettings({ silent: false })}
              className="inline-flex items-center gap-1.5 font-semibold underline"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="w-full h-[360px] bg-surface rounded-lg animate-pulse" />
      ) : activeTab === 'cafe-profile' || activeTab === 'ordering' ? (
        <div className="w-full grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22 }}
            aria-label="Cafe profile"
            className="bg-surface rounded-lg p-6 flex flex-col gap-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                Cafe profile
              </h2>
              {!isOwner && (
                <span className="font-sans text-[11px] text-muted bg-background px-2 py-0.5 rounded-sm">
                  Owner-only edits
                </span>
              )}
            </div>

            <label className="w-full bg-background rounded-md p-4 flex flex-col gap-0.5 focus-within:ring-2 focus-within:ring-primary">
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Cafe name
              </span>
              <input
                type="text"
                disabled={!isOwner}
                value={profile.name}
                onChange={(e) =>
                  setProfile((prev) => ({ ...prev, name: e.target.value }))
                }
                className="w-full bg-transparent font-sans font-normal text-[14px] leading-[22px] text-text focus:outline-none disabled:opacity-70"
              />
            </label>

            <label className="w-full bg-background rounded-md p-4 flex flex-col gap-0.5 focus-within:ring-2 focus-within:ring-primary">
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Public URL
              </span>
              <input
                type="text"
                disabled={!isOwner}
                value={profile.publicUrl}
                onChange={(e) =>
                  setProfile((prev) => ({ ...prev, publicUrl: e.target.value }))
                }
                className="w-full bg-transparent font-sans font-normal text-[14px] leading-[22px] text-text focus:outline-none disabled:opacity-70"
              />
            </label>

            <label className="w-full bg-background rounded-md p-4 flex flex-col gap-0.5 focus-within:ring-2 focus-within:ring-primary">
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Contact email
              </span>
              <input
                type="email"
                disabled={!isOwner}
                value={profile.contactEmail}
                onChange={(e) =>
                  setProfile((prev) => ({ ...prev, contactEmail: e.target.value }))
                }
                className="w-full bg-transparent font-sans font-normal text-[14px] leading-[22px] text-text focus:outline-none disabled:opacity-70"
              />
            </label>

            <label className="w-full bg-background rounded-md p-4 flex flex-col gap-0.5 focus-within:ring-2 focus-within:ring-primary">
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Address
              </span>
              <input
                type="text"
                disabled={!isOwner}
                value={profile.address}
                onChange={(e) =>
                  setProfile((prev) => ({ ...prev, address: e.target.value }))
                }
                className="w-full bg-transparent font-sans font-normal text-[14px] leading-[22px] text-text focus:outline-none disabled:opacity-70"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="w-full bg-background rounded-md p-4 flex flex-col gap-0.5 focus-within:ring-2 focus-within:ring-primary">
                <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                  Phone
                </span>
                <input
                  type="text"
                  disabled={!isOwner}
                  placeholder="+91 98765 43210"
                  value={profile.phone}
                  onChange={(e) =>
                    setProfile((prev) => ({ ...prev, phone: e.target.value }))
                  }
                  className="w-full bg-transparent font-sans font-normal text-[14px] leading-[22px] text-text focus:outline-none disabled:opacity-70"
                />
              </label>

              <label className="w-full bg-background rounded-md p-4 flex flex-col gap-0.5 focus-within:ring-2 focus-within:ring-primary">
                <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                  GSTIN (shown on customer bills)
                </span>
                <input
                  type="text"
                  disabled={!isOwner}
                  maxLength={15}
                  placeholder="27AABCU9603R1ZM"
                  value={profile.gstin}
                  onChange={(e) =>
                    setProfile((prev) => ({ ...prev, gstin: e.target.value.toUpperCase() }))
                  }
                  className="w-full bg-transparent font-sans font-normal text-[14px] leading-[22px] text-text uppercase focus:outline-none disabled:opacity-70"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="w-full bg-background rounded-md p-4 flex flex-col gap-0.5 focus-within:ring-2 focus-within:ring-primary">
                <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                  Wi-Fi name
                </span>
                <input
                  type="text"
                  disabled={!isOwner}
                  value={profile.wifiName}
                  onChange={(e) =>
                    setProfile((prev) => ({ ...prev, wifiName: e.target.value }))
                  }
                  className="w-full bg-transparent font-sans font-normal text-[14px] leading-[22px] text-text focus:outline-none disabled:opacity-70"
                />
              </label>

              <label className="w-full bg-background rounded-md p-4 flex flex-col gap-0.5 focus-within:ring-2 focus-within:ring-primary">
                <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                  Timezone
                </span>
                <select
                  disabled={!isOwner}
                  value={profile.timezone}
                  onChange={(e) =>
                    setProfile((prev) => ({ ...prev, timezone: e.target.value }))
                  }
                  className="w-full bg-transparent font-sans font-normal text-[14px] leading-[22px] text-text focus:outline-none cursor-pointer disabled:opacity-70"
                >
                  {timezoneOptions.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </motion.section>

          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.05 }}
            aria-label="Ordering preferences and business hours"
            className="bg-surface rounded-lg p-6 flex flex-col gap-6"
          >
            <div className="flex flex-col gap-3">
              <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                Ordering preferences
              </h2>

              <div className="flex flex-col gap-3">
                {ORDERING_PREFERENCE_DEFS.map((pref) => {
                  const enabled = Boolean(preferences[pref.key]);
                  return (
                    <button
                      key={pref.key}
                      type="button"
                      onClick={() => handleTogglePreference(pref.key)}
                      aria-pressed={enabled}
                      className="w-full flex flex-col items-start gap-0.5 text-left rounded-sm px-2 py-1.5 -mx-2 hover:bg-background/70 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <span className="font-sans font-semibold text-[13px] leading-[18px] text-text">
                        {pref.title}
                      </span>
                      <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                        {enabled ? pref.onText : pref.offText}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col items-start gap-3">
              <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                Business hours
              </h2>

              <div className="w-full max-w-[280px] flex flex-col gap-1.5 font-sans font-normal text-[13px] leading-[20px]">
                <div className="flex items-center justify-between gap-4">
                  <span className="text-muted">Mon – Fri</span>
                  <span className="text-text">{hours.weekday || '—'}</span>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <span className="text-muted">Sat – Sun</span>
                  <span className="text-text">{hours.weekend || '—'}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setHoursDraft(hours);
                  setIsHoursOpen(true);
                }}
                className="px-2.5 py-1.5 -ml-2.5 rounded-sm font-sans font-semibold text-[13px] leading-[18px] text-text hover:bg-background hover:text-primary transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Edit business hours
              </button>
            </div>
          </motion.section>
        </div>
      ) : activeTab === 'branding' ? (
        <BrandingPanel
          branding={branding}
          cafeName={profile.name}
          isOwner={isOwner}
          onDraftChange={(draft) => {
            brandingDraftRef.current = draft;
          }}
          onSaved={(next) => next && setBranding(next)}
          onError={setActionError}
        />
      ) : activeTab === 'loyalty' ? (
        <LoyaltyPanel loyalty={loyalty} isOwner={isOwner} onSaved={applySettingsPayload} onError={setActionError} />
      ) : activeTab === 'payments' ? (
        <div className="w-full flex flex-col gap-4">
        <PaymentOptionsCard preferences={preferences} onChange={handleChangePayment} disabled={isSaving} />
        <UpiSettingsCard
          upi={upi}
          paymentMethods={preferences.paymentMethods}
          onSaved={applySettingsPayload}
          onError={setActionError}
        />
        <section className="w-full bg-surface rounded-lg p-6 flex flex-col gap-4 max-w-[680px]">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
              Tax configuration
            </h2>
            {!isOwner && (
              <span className="font-sans text-[11px] text-muted bg-background px-2 py-0.5 rounded-sm">
                Owner-only edits
              </span>
            )}
          </div>

          <label className="w-full bg-background rounded-md p-4 flex flex-col gap-1 focus-within:ring-2 focus-within:ring-primary">
            <span className="font-sans text-[12px] text-muted">
              Cafe GST rate (%) — split equally into CGST + SGST on customer bills (0%–50%)
            </span>
            <input
              type="number"
              step="0.01"
              min="0"
              max="50"
              disabled={!isOwner}
              value={taxRatePercent}
              onChange={(e) => setTaxRatePercent(e.target.value)}
              className="w-full bg-transparent font-sans text-[14px] text-text focus:outline-none disabled:opacity-70"
            />
            <span className="font-sans text-[11px] text-muted pt-1">
              Split preview: CGST {((Number(taxRatePercent) || 0) / 2).toFixed(2)}% + SGST{' '}
              {((Number(taxRatePercent) || 0) / 2).toFixed(2)}%
            </span>
          </label>

        </section>
        </div>
      ) : activeTab === 'notifications' ? (
        <section className="w-full bg-surface rounded-lg p-6 flex flex-col gap-4 max-w-[680px]">
          <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
            Notifications
          </h2>
          <button
            type="button"
            onClick={() => handleTogglePreference('soundAlerts')}
            className="bg-background rounded-md p-4 flex items-center justify-between text-left"
          >
            <div>
              <p className="font-sans font-semibold text-[14px] text-text">
                Kitchen sound alerts
              </p>
              <p className="font-sans text-[12px] text-muted">
                Default preference for chime when new orders arrive
              </p>
            </div>
            <span className="px-3 py-1 rounded-sm bg-secondary text-primary font-sans text-[12px]">
              {preferences.soundAlerts ? 'On' : 'Off'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => handleTogglePreference('dailySummary')}
            className="bg-background rounded-md p-4 flex items-center justify-between text-left"
          >
            <div>
              <p className="font-sans font-semibold text-[14px] text-text">
                Daily closeout summary
              </p>
              <p className="font-sans text-[12px] text-muted">
                Daily closeout summary preference for {profile.contactEmail || 'cafe owner'}
              </p>
            </div>
            <span className="px-3 py-1 rounded-sm bg-secondary text-primary font-sans text-[12px]">
              {preferences.dailySummary ? 'On' : 'Off'}
            </span>
          </button>
          <div className="pt-2 border-t border-border">
            <GuestMessagesPanel
              notifications={notifications}
              isOwner={isOwner}
              onSaved={applySettingsPayload}
              onError={setActionError}
            />
          </div>
        </section>
      ) : (
        <section className="w-full bg-surface rounded-lg p-6 flex flex-col gap-3 max-w-[680px]">
          <span className="self-start px-3 py-1 rounded-sm bg-secondary text-primary font-sans text-[12px]">
            Workspace billing
          </span>
          <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
            {profile.name || user?.cafe?.name || 'Cafe workspace'}
          </h2>
          <p className="font-sans text-[14px] leading-[22px] text-muted">
            See your current plan, renew or change it, and check your past payments.
          </p>
          <Link
            to="/subscription"
            className="self-start px-4 py-2.5 rounded-md bg-primary text-surface font-sans font-semibold text-[14px] leading-[20px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            Manage subscription
          </Link>
        </section>
      )}

      <AnimatePresence>
        {isHoursOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label="Edit business hours"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsHoursOpen(false)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.form
              onSubmit={handleSaveHours}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[400px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-heading font-bold text-[20px] leading-[28px] text-text">
                  Edit business hours
                </h3>
                <button
                  type="button"
                  onClick={() => setIsHoursOpen(false)}
                  aria-label="Close hours modal"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Mon – Fri</span>
                <input
                  type="text"
                  required
                  value={hoursDraft.weekday}
                  onChange={(e) =>
                    setHoursDraft((prev) => ({ ...prev, weekday: e.target.value }))
                  }
                  className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Sat – Sun</span>
                <input
                  type="text"
                  required
                  value={hoursDraft.weekend}
                  onChange={(e) =>
                    setHoursDraft((prev) => ({ ...prev, weekend: e.target.value }))
                  }
                  className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsHoursOpen(false)}
                  className="px-4 py-2.5 rounded-md bg-background font-sans font-semibold text-[14px] text-text"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 rounded-md bg-primary font-sans font-semibold text-[14px] text-surface disabled:opacity-50"
                >
                  {isSaving ? 'Saving...' : 'Save hours'}
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
