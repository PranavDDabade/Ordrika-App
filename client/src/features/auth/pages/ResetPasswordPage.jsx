import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle, Eye, EyeOff, Lock } from 'lucide-react';
import { resetPassword, verifyPasswordResetToken } from '../../../services/authService';
import { formatRoleLabel } from '../../../utils/roleRouting';

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

function PasswordField({ id, label, value, onChange, placeholder, disabled }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-sans font-semibold text-[13px] leading-[18px] text-text">
        {label}
      </label>
      <div className="relative flex items-center">
        <Lock className="w-4 h-4 text-muted absolute left-3.5 pointer-events-none" aria-hidden="true" />
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          autoComplete="new-password"
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          disabled={disabled}
          maxLength={MAX_PASSWORD_LENGTH}
          className="w-full bg-background border border-border rounded-md pl-10 pr-11 py-3 font-sans text-[14px] leading-[20px] text-text placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60"
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          className="absolute right-2.5 p-1.5 rounded-sm text-muted hover:text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {visible ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}

/**
 * Opened from the reset email. Checks the link first so an expired one says so before the user
 * types anything, then sets the new password and sends them to sign in.
 */
export default function ResetPasswordPage() {
  const navigate = useNavigate();
  const [token, setToken] = useState('');
  const [status, setStatus] = useState('checking'); // checking | ready | invalid
  const [account, setAccount] = useState(null);
  const [linkError, setLinkError] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get('token')?.trim() || '';
    // Keep the one-time token out of the address bar, history and screenshots
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname);
    if (!raw) {
      setStatus('invalid');
      return;
    }
    setToken(raw);
    verifyPasswordResetToken(raw)
      .then((info) => {
        setAccount(info);
        setStatus('ready');
      })
      .catch((err) => {
        setLinkError(err?.message || '');
        setStatus('invalid');
      });
  }, []);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setErrorMessage('');
    if (password.length < MIN_PASSWORD_LENGTH) {
      setErrorMessage(`Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
      return;
    }
    if (!password.trim()) {
      setErrorMessage('Password cannot be only spaces.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }
    setIsSubmitting(true);
    try {
      const result = await resetPassword({ token, password });
      setPassword('');
      setConfirmPassword('');
      navigate('/login', {
        replace: true,
        state: {
          successNotice: 'Password changed. Sign in with your new password.',
          cafeSlug: result.cafeSlug,
        },
      });
    } catch (err) {
      if (err?.data?.error?.code === 'RESET_LINK_INVALID') {
        setLinkError(err.message);
        setStatus('invalid');
      } else {
        setErrorMessage(err?.message || 'Could not change the password. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh w-full bg-background flex items-center justify-center p-5 sm:p-8">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22 }}
        className="w-full max-w-[440px] bg-surface rounded-lg border border-border p-6 sm:p-8 flex flex-col gap-6"
      >
        <div className="flex items-center justify-between">
          <span className="font-heading font-bold text-[24px] leading-[30px] text-primary">CafeFlow</span>
          <span className="px-3 py-1 rounded-sm bg-secondary text-primary font-sans text-[12px] leading-[18px]">
            Staff portal
          </span>
        </div>

        {status === 'checking' && (
          <p className="font-sans text-[14px] leading-[22px] text-muted" role="status">
            Checking your link…
          </p>
        )}

        {status === 'invalid' && (
          <div className="flex flex-col gap-4" data-testid="reset-invalid">
            <div className="w-11 h-11 rounded-md bg-warning flex items-center justify-center text-danger">
              <AlertCircle className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1">
              <h1 className="font-heading font-bold text-[24px] leading-[32px] text-text">
                This link doesn't work any more
              </h1>
              <p className="font-sans text-[14px] leading-[22px] text-muted">
                {linkError ||
                  'Reset links work once and expire after 30 minutes. Ask for a new one and use the newest email.'}
              </p>
            </div>
            <Link
              to="/forgot-password"
              className="w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center hover:opacity-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Send a new link
            </Link>
            <Link to="/login" className="font-sans text-[13px] font-semibold text-primary text-center hover:underline">
              Back to sign in
            </Link>
          </div>
        )}

        {status === 'ready' && (
          <>
            <div className="flex flex-col gap-1">
              <h1 className="font-heading font-bold text-[24px] leading-[32px] text-text">Choose a new password</h1>
              <p className="font-sans text-[14px] leading-[22px] text-muted">
                You'll be signed out on every device once it's changed.
              </p>
            </div>

            {account && (
              <div className="rounded-md bg-background border border-border p-4 flex flex-col gap-1" data-testid="reset-account">
                <p className="font-sans font-semibold text-[14px] leading-[20px] text-text">{account.email}</p>
                <p className="font-sans text-[13px] leading-[18px] text-muted">
                  {[account.cafeName, formatRoleLabel(account.role)].filter(Boolean).join(' · ')}
                </p>
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="w-full rounded-md bg-warning border border-danger/25 px-4 py-3 flex items-start gap-2.5 text-danger"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <p className="font-sans text-[13px] leading-[19px] text-danger">{errorMessage}</p>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
              <PasswordField
                id="reset-password"
                label="New password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (errorMessage) setErrorMessage('');
                }}
                placeholder="At least 8 characters"
                disabled={isSubmitting}
              />
              <PasswordField
                id="reset-confirm-password"
                label="Confirm password"
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (errorMessage) setErrorMessage('');
                }}
                placeholder="Re-enter your password"
                disabled={isSubmitting}
              />
              <motion.button
                type="submit"
                disabled={isSubmitting}
                whileHover={{ scale: isSubmitting ? 1 : 1.01 }}
                whileTap={{ scale: isSubmitting ? 1 : 0.98 }}
                className="mt-1 w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center hover:opacity-95 transition-opacity disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {isSubmitting ? 'Saving…' : 'Change password'}
              </motion.button>
            </form>
          </>
        )}
      </motion.div>
    </div>
  );
}
