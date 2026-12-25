import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle, ArrowLeft, Mail, MailCheck } from 'lucide-react';
import { requestPasswordReset } from '../../../services/authService';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Staff "Forgot password". The server answers the same way whether or not the email has an
 * account, so this page always shows the same "check your inbox" screen after sending.
 */
export default function ForgotPasswordPage() {
  const location = useLocation();
  const [email, setEmail] = useState(location.state?.email || '');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [sentTo, setSentTo] = useState('');

  const handleSubmit = async (event) => {
    event.preventDefault();
    const clean = email.trim();
    if (!EMAIL_PATTERN.test(clean)) {
      setErrorMessage('Enter the email address you sign in with.');
      return;
    }
    setIsSubmitting(true);
    setErrorMessage('');
    try {
      await requestPasswordReset(clean);
      setSentTo(clean);
    } catch (err) {
      setErrorMessage(err?.message || 'Could not send the email. Please try again.');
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
            Staff portal
          </span>
        </div>

        {sentTo ? (
          <div className="flex flex-col gap-4" role="status" data-testid="forgot-sent">
            <div className="w-11 h-11 rounded-md bg-secondary flex items-center justify-center text-primary">
              <MailCheck className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1">
              <h1 className="font-heading font-bold text-[24px] leading-[32px] text-text">
                Check your email
              </h1>
              <p className="font-sans text-[14px] leading-[22px] text-muted">
                If <strong className="text-text">{sentTo}</strong> has a CafeFlow account, we've sent a
                link to reset the password. It works once and expires in 30 minutes.
              </p>
            </div>
            <ul className="rounded-md bg-background border border-border p-4 flex flex-col gap-1.5 font-sans text-[13px] leading-[19px] text-muted list-disc pl-8">
              <li>Look in your spam or promotions folder too.</li>
              <li>Invited but never set a password? Ask your cafe owner to resend the invitation.</li>
            </ul>
            <button
              type="button"
              onClick={() => setSentTo('')}
              className="w-full bg-surface border border-border text-text rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] hover:bg-background focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Use a different email
            </button>
            <Link
              to="/login"
              className="w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center hover:opacity-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Back to sign in
            </Link>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              <h1 className="font-heading font-bold text-[24px] leading-[32px] text-text">
                Forgot your password?
              </h1>
              <p className="font-sans text-[14px] leading-[22px] text-muted">
                Enter the email you sign in with and we'll send you a link to choose a new one.
              </p>
            </div>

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
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="forgot-email"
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
                    id="forgot-email"
                    type="email"
                    autoComplete="email"
                    autoFocus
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

              <motion.button
                type="submit"
                disabled={isSubmitting}
                whileHover={{ scale: isSubmitting ? 1 : 1.01 }}
                whileTap={{ scale: isSubmitting ? 1 : 0.98 }}
                className="mt-1 w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center hover:opacity-95 transition-opacity disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {isSubmitting ? 'Sending…' : 'Send reset link'}
              </motion.button>

              <Link
                to="/login"
                className="inline-flex items-center justify-center gap-1.5 font-sans text-[13px] leading-[18px] font-semibold text-primary hover:underline"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                Back to sign in
              </Link>
            </form>
          </>
        )}
      </motion.div>
    </div>
  );
}
