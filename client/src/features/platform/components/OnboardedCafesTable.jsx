import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';

function formatShortDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export default function OnboardedCafesTable({
  cafes = [],
  isLoading = false,
  showViewAll = true,
}) {
  return (
    <motion.section
      aria-label="Recently onboarded cafes"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, delay: 0.2 }}
      className="w-full bg-surface rounded-lg overflow-hidden"
    >
      <div className="w-full p-5 flex items-start justify-between gap-4">
        <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
          Recently onboarded cafes
        </h2>
        {showViewAll && (
          <Link
            to="/platform/cafes"
            className="font-sans font-normal text-[12px] leading-[18px] text-primary hover:underline whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
          >
            View all records
          </Link>
        )}
      </div>

      <div className="w-full overflow-x-auto">
        <div className="min-w-[640px]">
          <div className="bg-background p-3 grid grid-cols-5 gap-4">
            <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
              Cafe
            </span>
            <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
              Location
            </span>
            <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
              Slug
            </span>
            <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
              Status
            </span>
            <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
              Registered
            </span>
          </div>

          {isLoading ? (
            <div className="p-8 text-center font-sans text-[14px] text-muted">
              Loading recent cafes...
            </div>
          ) : cafes.length === 0 ? (
            <div className="p-8 text-center font-sans text-[14px] text-muted">
              No cafes registered yet.
            </div>
          ) : (
            cafes.map((cafe) => (
              <div
                key={cafe.id}
                className="p-4 grid grid-cols-5 gap-4 items-center border-b border-border last:border-b-0 font-sans font-normal text-[14px] leading-[22px] text-text hover:bg-background/40 transition-colors"
              >
                <span>{cafe.name}</span>
                <span>{cafe.location || '—'}</span>
                <span className="font-mono text-[12px] text-muted">{cafe.slug}</span>
                <span>{cafe.status}</span>
                <span>{formatShortDate(cafe.createdAt)}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </motion.section>
  );
}
