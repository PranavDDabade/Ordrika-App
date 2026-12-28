import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle, ArrowLeft, Building2, CheckCircle2, Eye, EyeOff, Lock, Mail } from 'lucide-react';
import SessionCheckScreen from '../../../components/auth/SessionCheckScreen.jsx';
import { useAuth } from '../../../context/AuthContext';
import { formatRoleLabel, resolvePostLoginDestination } from '../../../utils/roleRouting';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, token, isAuthenticated, isLoading, login, sessionError, clearSessionError } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const [memberships, setMemberships] = useState(null);
  const [selectedMembershipKey, setSelectedMembershipKey] = useState('');

  const routeAuthNotice = location.state?.authNotice || null;
  // Shown after a password reset
  const successNotice = location.state?.successNotice || '';

  useEffect(() => {
    if (routeAuthNotice) {
      setErrorMessage(routeAuthNotice);
    } else if (sessionError?.type === 'auth' && sessionError.message) {
      setErrorMessage(sessionError.message);
    }
  }, [routeAuthNotice, sessionError]);

  if (!isLoading && isAuthenticated && user) {
    const destination = resolvePostLoginDestination(location.state?.from, user.role);
    return <Navigate to={destination} replace />;
  }
  // Already signed in, but the server has not answered yet: no need for the password
  if (token && !user) return <SessionCheckScreen />;

  const getMembershipKey = (membership) =>
    `${membership?.cafeId ?? 'platform'}::${membership?.role || ''}`;

  const validateCredentials = () => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      return 'Please enter your work email address.';
    }
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      return 'Please enter a valid email address.';
    }
    if (!password) {
      return 'Please enter your password.';
    }
    return '';
  };

  const completeLogin = async (payload) => {
    setIsSubmitting(true);
    setErrorMessage('');
    clearSessionError();

    try {
      const result = await login(payload);

      if (result.requiresCafeSelection) {
        const list = result.memberships || [];
        setMemberships(list);
        if (list.length > 0) {
          setSelectedMembershipKey(getMembershipKey(list[0]));
        }
        return;
      }

      const destination = resolvePostLoginDestination(
        location.state?.from,
        result.user?.role
      );
      navigate(destination, { replace: true });
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to sign in. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCredentialsSubmit = async (event) => {
    event.preventDefault();
    const validationError = validateCredentials();
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    await completeLogin({
      email: email.trim(),
      password,
    });
  };

  const handleWorkspaceSubmit = async (event) => {
    event.preventDefault();
    if (!memberships || memberships.length === 0) return;

    const chosen =
      memberships.find((m) => getMembershipKey(m) === selectedMembershipKey) ||
      memberships[0];

    await completeLogin({
      email: email.trim(),
      password,
      cafeId: chosen.cafeId,
      cafeSlug: chosen.cafeSlug,
    });
  };

  const handleBackToCredentials = () => {
    setMemberships(null);
    setSelectedMembershipKey('');
    setErrorMessage('');
  };

  return (
    <div className="min-h-dvh w-full bg-background flex flex-col lg:flex-row">
      {/* Left Brand Panel (Desktop) */}
      <aside className="hidden lg:flex lg:w-[420px] xl:w-[460px] shrink-0 bg-primary text-surface p-10 flex-col justify-between">
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-3">
            <span className="font-heading font-bold text-[30px] leading-[36px] tracking-tight text-surface">
              CafeFlow
            </span>
          </div>

          <div className="mt-8 flex flex-col gap-3">
            <span className="inline-flex w-fit px-3 py-1 rounded-sm bg-surface/10 text-secondary font-sans text-[12px] leading-[18px]">
              STAFF &amp; OPERATIONS PORTAL
            </span>
            <h2 className="font-heading font-bold text-[32px] leading-[40px] text-surface">
              Calm, connected service from table to kitchen.
            </h2>
            <p className="font-sans text-[14px] leading-[22px] text-secondary/90">
              Sign in with your assigned CafeFlow account to access kitchen tickets,
              floor tables, cafe management, or platform controls.
            </p>
          </div>
        </div>

        <div className="border-t border-surface/15 pt-5 flex flex-col gap-1">
          <p className="font-sans font-semibold text-[13px] leading-[18px] text-surface">
            Role-scoped workspace access
          </p>
          <p className="font-sans text-[12px] leading-[18px] text-secondary/85">
            Sessions are verified against your active cafe workspace and role permissions.
          </p>
        </div>
      </aside>

      {/* Right Sign-in Container */}
      <main className="flex-1 flex items-center justify-center p-5 sm:p-8 lg:p-12">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22 }}
          className="w-full max-w-[420px] bg-surface rounded-lg border border-border p-6 sm:p-8 flex flex-col gap-6"
        >
          {/* Mobile Brand Header */}
          <div className="flex items-center justify-between lg:hidden">
            <span className="font-heading font-bold text-[24px] leading-[30px] text-primary">
              CafeFlow
            </span>
            <span className="px-2.5 py-1 rounded-sm bg-secondary text-primary font-sans text-[11px] leading-[16px]">
              Staff portal
            </span>
          </div>

          {!memberships ? (
            <>
              <div className="flex flex-col gap-1">
                <h1 className="font-heading font-bold text-[26px] leading-[34px] text-text">
                  Staff sign in
                </h1>
                <p className="font-sans text-[14px] leading-[22px] text-muted">
                  Enter your email and password to open your dashboard.
                </p>
              </div>

              {successNotice && !errorMessage && (
                <div
                  role="status"
                  data-testid="login-success-notice"
                  className="w-full rounded-md bg-secondary border border-primary/20 px-4 py-3 flex items-start gap-2.5 text-primary"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="font-sans text-[13px] leading-[19px] text-primary">{successNotice}</p>
                </div>
              )}

              {errorMessage && (
                <div
                  role="alert"
                  className="w-full rounded-md bg-warning border border-danger/25 px-4 py-3 flex items-start gap-2.5 text-danger"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="font-sans text-[13px] leading-[19px] text-danger">
                    {errorMessage}
                  </p>
                </div>
              )}

              <form onSubmit={handleCredentialsSubmit} noValidate className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="login-email"
                    className="font-sans font-semibold text-[13px] leading-[18px] text-text"
                  >
                    Email address
                  </label>
                  <div className="relative flex items-center">
                    <Mail
                      className="w-4 h-4 text-muted absolute left-3.5 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="login-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (errorMessage) setErrorMessage('');
                      }}
                      placeholder="name@cafe.com"
                      disabled={isSubmitting}
                      className="w-full bg-background border border-border rounded-md pl-10 pr-4 py-3 font-sans text-[14px] leading-[20px] text-text placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor="login-password"
                      className="font-sans font-semibold text-[13px] leading-[18px] text-text"
                    >
                      Password
                    </label>
                    <Link
                      to="/forgot-password"
                      state={{ email: email.trim() }}
                      className="font-sans text-[12px] leading-[18px] font-semibold text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                    >
                      Forgot password?
                    </Link>
                  </div>
                  <div className="relative flex items-center">
                    <Lock
                      className="w-4 h-4 text-muted absolute left-3.5 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="login-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (errorMessage) setErrorMessage('');
                      }}
                      placeholder="Enter your password"
                      disabled={isSubmitting}
                      className="w-full bg-background border border-border rounded-md pl-10 pr-11 py-3 font-sans text-[14px] leading-[20px] text-text placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 p-1.5 rounded-sm text-muted hover:text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <motion.button
                  type="submit"
                  disabled={isSubmitting || isLoading}
                  whileHover={{ scale: isSubmitting ? 1 : 1.01 }}
                  whileTap={{ scale: isSubmitting ? 1 : 0.98 }}
                  className="mt-1 w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center hover:opacity-95 transition-opacity disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                >
                  {isSubmitting ? 'Signing in…' : 'Sign in'}
                </motion.button>
              </form>

              <p className="font-sans text-[13px] text-center text-muted pt-2 border-t border-border">
                Setting up a new cafe?{' '}
                <Link to="/signup" className="font-semibold text-primary hover:underline">
                  Create cafe admin account
                </Link>
              </p>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={handleBackToCredentials}
                  className="w-fit inline-flex items-center gap-1.5 font-sans text-[12px] leading-[18px] text-muted hover:text-text mb-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Back</span>
                </button>
                <h1 className="font-heading font-bold text-[24px] leading-[32px] text-text">
                  Select a cafe workspace
                </h1>
                <p className="font-sans text-[14px] leading-[22px] text-muted">
                  Your account is associated with multiple workspaces. Choose where to
                  sign in.
                </p>
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="w-full rounded-md bg-warning border border-danger/25 px-4 py-3 flex items-start gap-2.5 text-danger"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="font-sans text-[13px] leading-[19px] text-danger">
                    {errorMessage}
                  </p>
                </div>
              )}

              <form onSubmit={handleWorkspaceSubmit} className="flex flex-col gap-3">
                <div className="flex flex-col gap-2" role="radiogroup" aria-label="Cafe workspaces">
                  {memberships.map((membership) => {
                    const key = getMembershipKey(membership);
                    const isSelected = key === selectedMembershipKey;
                    return (
                      <button
                        key={key}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        onClick={() => setSelectedMembershipKey(key)}
                        className={`w-full rounded-md p-3.5 border text-left flex items-center justify-between gap-3 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                          isSelected
                            ? 'bg-secondary/60 border-primary'
                            : 'bg-background border-border hover:bg-secondary/25'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-sm bg-surface border border-border flex items-center justify-center text-primary shrink-0">
                            <Building2 className="w-4 h-4" aria-hidden="true" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-sans font-semibold text-[14px] leading-[20px] text-text truncate">
                              {membership.cafeName || 'CafeFlow Platform'}
                            </p>
                            {membership.cafeSlug && (
                              <p className="font-sans text-[12px] leading-[18px] text-muted truncate">
                                {membership.cafeSlug}
                              </p>
                            )}
                          </div>
                        </div>

                        <span className="px-2.5 py-1 rounded-sm bg-surface border border-border font-sans text-[12px] leading-[16px] text-primary shrink-0">
                          {formatRoleLabel(membership.role)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <motion.button
                  type="submit"
                  disabled={isSubmitting}
                  whileHover={{ scale: isSubmitting ? 1 : 1.01 }}
                  whileTap={{ scale: isSubmitting ? 1 : 0.98 }}
                  className="mt-2 w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center hover:opacity-95 transition-opacity disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {isSubmitting ? 'Opening workspace…' : 'Continue to workspace'}
                </motion.button>
              </form>
            </>
          )}
        </motion.div>
      </main>
    </div>
  );
}
