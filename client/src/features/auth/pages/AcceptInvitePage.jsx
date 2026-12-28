import { PASSWORD_MIN_LENGTH, passwordProblem } from '../../../utils/passwordPolicy';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Lock } from 'lucide-react';
import { acceptInvite } from '../../../services/authService';
import { formatRoleLabel } from '../../../utils/roleRouting';

export default function AcceptInvitePage() {
  const [inviteToken, setInviteToken] = useState('');
  const [tokenChecked, setTokenChecked] = useState(false);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [activatedUser, setActivatedUser] = useState(null);
  const [successMessage, setSuccessMessage] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const rawToken = params.get('token');
    if (rawToken && rawToken.trim()) {
      setInviteToken(rawToken.trim());
    }
    setTokenChecked(true);

    // Immediately remove invitation token from visible URL bar
    if (window.location.search) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setErrorMessage('');

    if (!inviteToken) {
      setErrorMessage('Invitation token is missing. Please open the full link from your invitation.');
      return;
    }

    const problem = passwordProblem(password);
    if (problem) {
      setErrorMessage(problem);
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await acceptInvite({
        token: inviteToken,
        password,
      });

      setInviteToken('');
      setPassword('');
      setConfirmPassword('');
      setActivatedUser(result.user);
      setSuccessMessage(result.message || 'Invitation accepted. Account is now active.');
    } catch (err) {
      setErrorMessage(
        err?.message || 'Unable to accept invitation. The link may be invalid or expired.'
      );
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
          <span className="font-heading font-bold text-[24px] leading-[30px] text-primary">
            CafeFlow
          </span>
          <span className="px-3 py-1 rounded-sm bg-secondary text-primary font-sans text-[12px] leading-[18px]">
            Staff onboarding
          </span>
        </div>

        {successMessage ? (
          <div className="flex flex-col gap-4">
            <div className="w-11 h-11 rounded-md bg-secondary flex items-center justify-center text-primary">
              <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
            </div>

            <div className="flex flex-col gap-1">
              <h1 className="font-heading font-bold text-[24px] leading-[32px] text-text">
                Account activated
              </h1>
              <p className="font-sans text-[14px] leading-[22px] text-muted">
                {successMessage}
              </p>
            </div>

            {activatedUser && (
              <div className="rounded-md bg-background border border-border p-4 flex flex-col gap-1">
                <p className="font-sans font-semibold text-[14px] leading-[20px] text-text">
                  {activatedUser.name}
                </p>
                <p className="font-sans text-[13px] leading-[18px] text-muted">
                  {activatedUser.email} · {formatRoleLabel(activatedUser.role)}
                </p>
              </div>
            )}

            <Link
              to="/login"
              className="w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center hover:opacity-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Continue to sign in
            </Link>
          </div>
        ) : tokenChecked && !inviteToken ? (
          <div className="flex flex-col gap-4">
            <div className="w-11 h-11 rounded-md bg-warning flex items-center justify-center text-danger">
              <AlertCircle className="w-6 h-6" aria-hidden="true" />
            </div>

            <div className="flex flex-col gap-1">
              <h1 className="font-heading font-bold text-[24px] leading-[32px] text-text">
                Invalid invitation link
              </h1>
              <p className="font-sans text-[14px] leading-[22px] text-muted">
                No invitation token was found. Ask your cafe owner or administrator to resend your
                invitation link.
              </p>
            </div>

            <Link
              to="/login"
              className="w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center hover:opacity-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Go to sign in
            </Link>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              <h1 className="font-heading font-bold text-[24px] leading-[32px] text-text">
                Accept your invitation
              </h1>
              <p className="font-sans text-[14px] leading-[22px] text-muted">
                Create a password to activate your CafeFlow staff account.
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

            <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="invite-password"
                  className="font-sans font-semibold text-[13px] leading-[18px] text-text"
                >
                  New password
                </label>
                <div className="relative flex items-center">
                  <Lock
                    className="w-4 h-4 text-muted absolute left-3.5 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="invite-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errorMessage) setErrorMessage('');
                    }}
                    placeholder={`At least ${PASSWORD_MIN_LENGTH} characters`}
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

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="invite-confirm-password"
                  className="font-sans font-semibold text-[13px] leading-[18px] text-text"
                >
                  Confirm password
                </label>
                <div className="relative flex items-center">
                  <Lock
                    className="w-4 h-4 text-muted absolute left-3.5 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="invite-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (errorMessage) setErrorMessage('');
                    }}
                    placeholder="Re-enter your password"
                    disabled={isSubmitting}
                    className="w-full bg-background border border-border rounded-md pl-10 pr-11 py-3 font-sans text-[14px] leading-[20px] text-text placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={
                      showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                    }
                    className="absolute right-2.5 p-1.5 rounded-sm text-muted hover:text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <motion.button
                type="submit"
                disabled={isSubmitting}
                whileHover={{ scale: isSubmitting ? 1 : 1.01 }}
                whileTap={{ scale: isSubmitting ? 1 : 0.98 }}
                className="mt-1 w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center hover:opacity-95 transition-opacity disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {isSubmitting ? 'Activating account…' : 'Set password & activate'}
              </motion.button>

              <p className="font-sans text-[12px] leading-[18px] text-muted text-center">
                Already have an account?{' '}
                <Link to="/login" className="text-primary font-semibold hover:underline">
                  Sign in
                </Link>
              </p>
            </form>
          </>
        )}
      </motion.div>
    </div>
  );
}
