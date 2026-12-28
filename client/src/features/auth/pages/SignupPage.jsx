import { PASSWORD_MIN_LENGTH, passwordProblem } from '../../../utils/passwordPolicy';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  Coffee,
  Eye,
  EyeOff,
  Globe,
  Lock,
  Mail,
  MapPin,
  User,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import PolicyConsent from '../../legal/components/PolicyConsent';
import { currentPolicyVersions } from '../../../utils/policies';
import { resolvePostLoginDestination } from '../../../utils/roleRouting';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const TIMEZONE_OPTIONS = [
  'Asia/Kolkata',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/London',
  'UTC',
];

function slugify(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export default function SignupPage() {
  const navigate = useNavigate();
  const { user, isAuthenticated, isLoading, register, clearSessionError } = useAuth();

  const [ownerName, setOwnerName] = useState('');
  const [email, setEmail] = useState('');
  const [cafeName, setCafeName] = useState('');
  const [cafeSlug, setCafeSlug] = useState('');
  const [slugEditedManually, setSlugEditedManually] = useState(false);
  const [location, setLocation] = useState('');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedPolicies, setAcceptedPolicies] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const errorRef = useRef(null);

  // The message is above the form, which is out of sight on a phone when the button is pressed
  useEffect(() => {
    if (errorMessage) errorRef.current?.scrollIntoView({ block: 'center' });
  }, [errorMessage]);

  if (!isLoading && isAuthenticated && user) {
    return <Navigate to={resolvePostLoginDestination(null, user.role)} replace />;
  }

  const handleCafeNameChange = (val) => {
    setCafeName(val);
    if (!slugEditedManually) {
      setCafeSlug(slugify(val));
    }
    if (errorMessage) setErrorMessage('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();

    const cleanName = ownerName.trim();
    const cleanEmail = email.trim();
    const cleanCafe = cafeName.trim();
    const cleanSlug = (cafeSlug || slugify(cleanCafe)).trim().toLowerCase();

    if (!cleanName) {
      setErrorMessage('Please enter your full name.');
      return;
    }
    if (!cleanEmail || !EMAIL_PATTERN.test(cleanEmail)) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }
    if (!cleanCafe) {
      setErrorMessage('Please enter your cafe name.');
      return;
    }
    if (!cleanSlug || !/^[a-z0-9-]+$/.test(cleanSlug)) {
      setErrorMessage('Cafe URL slug may contain only lowercase letters, numbers, and hyphens.');
      return;
    }
    const problem = passwordProblem(password, { email: cleanEmail, personal: [cleanName, cleanCafe] });
    if (problem) {
      setErrorMessage(problem);
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    if (!acceptedPolicies) {
      setErrorMessage('Please read and accept the policies to create your account.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage('');
    clearSessionError();

    try {
      const res = await register({
        ownerName: cleanName,
        email: cleanEmail,
        password,
        cafeName: cleanCafe,
        cafeSlug: cleanSlug,
        location: location.trim(),
        timezone,
        acceptedPolicies: currentPolicyVersions(),
      });

      const dest = resolvePostLoginDestination(null, res.user?.role || 'owner');
      navigate(dest, { replace: true });
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to create your cafe account. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh w-full bg-background flex flex-col lg:flex-row">
      {/* Left Brand Panel (Desktop) */}
      <aside className="hidden lg:flex lg:w-[420px] xl:w-[460px] shrink-0 bg-primary text-surface p-10 flex-col justify-between">
        <div className="flex flex-col gap-6">
          <span className="font-heading font-bold text-[30px] leading-[36px] tracking-tight text-surface">
            CafeFlow
          </span>

          <div className="mt-8 flex flex-col gap-3">
            <span className="inline-flex w-fit px-3 py-1 rounded-sm bg-surface/10 text-secondary font-sans text-[12px] leading-[18px]">
              CAFE OWNER ONBOARDING
            </span>
            <h2 className="font-heading font-bold text-[32px] leading-[40px] text-surface">
              Launch your own digital table menu in minutes.
            </h2>
            <p className="font-sans text-[14px] leading-[22px] text-secondary/90">
              Create your cafe admin workspace, set up menu categories, generate scannable
              table QR codes, and invite your kitchen &amp; floor team.
            </p>
          </div>
        </div>

        <div className="border-t border-surface/15 pt-5 flex flex-col gap-1">
          <p className="font-sans font-semibold text-[13px] leading-[18px] text-surface">
            Start from a clean workspace
          </p>
          <p className="font-sans text-[12px] leading-[18px] text-secondary/85">
            No demo clutter — build your exact menu, floor plan, and staff roster. New cafes start
            with a free trial, and no payment details are needed.
          </p>
        </div>
      </aside>

      {/* Right Registration Container */}
      <main className="flex-1 flex items-center justify-center p-5 sm:p-8 lg:p-10">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22 }}
          className="w-full max-w-[480px] bg-surface rounded-lg border border-border p-6 sm:p-8 flex flex-col gap-5"
        >
          <div className="flex items-center justify-between lg:hidden">
            <span className="font-heading font-bold text-[24px] leading-[30px] text-primary">
              CafeFlow
            </span>
            <span className="px-2.5 py-1 rounded-sm bg-secondary text-primary font-sans text-[11px] leading-[16px]">
              Cafe Admin Signup
            </span>
          </div>

          <div className="flex flex-col gap-1">
            <h1 className="font-heading font-bold text-[26px] leading-[34px] text-text">
              Create your cafe account
            </h1>
            <p className="font-sans text-[14px] leading-[22px] text-muted">
              Set up your Cafe Owner Admin workspace and start adding your menu &amp; tables.
            </p>
          </div>

          {errorMessage && (
            <div
              ref={errorRef}
              role="alert"
              className="w-full rounded-md bg-warning border border-danger/25 px-4 py-3 flex items-start gap-2.5 text-danger"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="font-sans text-[13px] leading-[19px] text-danger">
                {errorMessage}
              </p>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="signup-owner-name"
                  className="font-sans font-semibold text-[12px] text-text"
                >
                  Your full name
                </label>
                <div className="relative flex items-center">
                  <User className="w-4 h-4 text-muted absolute left-3 pointer-events-none" />
                  <input
                    id="signup-owner-name"
                    type="text"
                    required
                    value={ownerName}
                    onChange={(e) => {
                      setOwnerName(e.target.value);
                      if (errorMessage) setErrorMessage('');
                    }}
                    placeholder="Alex Morgan"
                    disabled={isSubmitting}
                    className="w-full bg-background border border-border rounded-md pl-9 pr-3 py-2.5 font-sans text-[14px] text-text placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="signup-email"
                  className="font-sans font-semibold text-[12px] text-text"
                >
                  Work email
                </label>
                <div className="relative flex items-center">
                  <Mail className="w-4 h-4 text-muted absolute left-3 pointer-events-none" />
                  <input
                    id="signup-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (errorMessage) setErrorMessage('');
                    }}
                    placeholder="alex@mycafe.com"
                    disabled={isSubmitting}
                    className="w-full bg-background border border-border rounded-md pl-9 pr-3 py-2.5 font-sans text-[14px] text-text placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="signup-cafe-name"
                className="font-sans font-semibold text-[12px] text-text"
              >
                Cafe name
              </label>
              <div className="relative flex items-center">
                <Coffee className="w-4 h-4 text-muted absolute left-3 pointer-events-none" />
                <input
                  id="signup-cafe-name"
                  type="text"
                  required
                  value={cafeName}
                  onChange={(e) => handleCafeNameChange(e.target.value)}
                  placeholder="Morning Roast Cafe"
                  disabled={isSubmitting}
                  className="w-full bg-background border border-border rounded-md pl-9 pr-3 py-2.5 font-sans text-[14px] text-text placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="signup-cafe-slug"
                className="font-sans font-semibold text-[12px] text-text"
              >
                Cafe URL slug
              </label>
              <input
                id="signup-cafe-slug"
                type="text"
                required
                value={cafeSlug}
                onChange={(e) => {
                  setSlugEditedManually(true);
                  setCafeSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''));
                  if (errorMessage) setErrorMessage('');
                }}
                placeholder="morning-roast-cafe"
                disabled={isSubmitting}
                className="w-full bg-background border border-border rounded-md px-3 py-2.5 font-mono text-[13px] text-text placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-primary"
              />
              <span className="font-sans text-[11px] text-muted">
                Customer QR links use: /customer/welcome?cafe={cafeSlug || 'your-cafe'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="signup-location"
                  className="font-sans font-semibold text-[12px] text-text"
                >
                  City / location (optional)
                </label>
                <div className="relative flex items-center">
                  <MapPin className="w-4 h-4 text-muted absolute left-3 pointer-events-none" />
                  <input
                    id="signup-location"
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Pune, IN"
                    disabled={isSubmitting}
                    className="w-full bg-background border border-border rounded-md pl-9 pr-3 py-2.5 font-sans text-[14px] text-text placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="signup-timezone"
                  className="font-sans font-semibold text-[12px] text-text"
                >
                  Timezone
                </label>
                <div className="relative flex items-center">
                  <Globe className="w-4 h-4 text-muted absolute left-3 pointer-events-none" />
                  <select
                    id="signup-timezone"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    disabled={isSubmitting}
                    className="w-full bg-background border border-border rounded-md pl-9 pr-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    {TIMEZONE_OPTIONS.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="signup-password"
                  className="font-sans font-semibold text-[12px] text-text"
                >
                  Password
                </label>
                <div className="relative flex items-center">
                  <Lock className="w-4 h-4 text-muted absolute left-3 pointer-events-none" />
                  <input
                    id="signup-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errorMessage) setErrorMessage('');
                    }}
                    placeholder={`At least ${PASSWORD_MIN_LENGTH} characters`}
                    disabled={isSubmitting}
                    className="w-full bg-background border border-border rounded-md pl-9 pr-9 py-2.5 font-sans text-[14px] text-text placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 p-1 text-muted hover:text-text"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="signup-confirm"
                  className="font-sans font-semibold text-[12px] text-text"
                >
                  Confirm password
                </label>
                <div className="relative flex items-center">
                  <Lock className="w-4 h-4 text-muted absolute left-3 pointer-events-none" />
                  <input
                    id="signup-confirm"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (errorMessage) setErrorMessage('');
                    }}
                    placeholder="Repeat password"
                    disabled={isSubmitting}
                    className="w-full bg-background border border-border rounded-md pl-9 pr-3 py-2.5 font-sans text-[14px] text-text placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
              </div>
            </div>

            <PolicyConsent
              checked={acceptedPolicies}
              disabled={isSubmitting}
              onChange={(checked) => {
                setAcceptedPolicies(checked);
                if (errorMessage) setErrorMessage('');
              }}
            />

            <motion.button
              type="submit"
              disabled={isSubmitting || isLoading}
              whileHover={{ scale: isSubmitting ? 1 : 1.01 }}
              whileTap={{ scale: isSubmitting ? 1 : 0.98 }}
              className="mt-1 w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center hover:opacity-95 transition-opacity disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              {isSubmitting ? 'Creating cafe workspace…' : 'Create cafe admin account'}
            </motion.button>
          </form>

          <p className="font-sans text-[13px] text-center text-muted pt-1 border-t border-border">
            Already have an account?{' '}
            <Link to="/login" className="font-semibold text-primary hover:underline">
              Sign in
            </Link>
          </p>
        </motion.div>
      </main>
    </div>
  );
}
