/**
 * Small illustrated cup with rising steam. Pure SVG + CSS keyframes (respects reduced motion).
 */
export default function SteamingCup({ size = 56, className = '', cup = 'rgb(var(--c-secondary))', steam = 'rgb(var(--c-accent))' }) {
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
    >
      {[22, 31, 40].map((x, i) => (
        <path
          key={x}
          d={`M${x} 22c-3-4 3-6 0-11`}
          fill="none"
          stroke={steam}
          strokeWidth="2.6"
          strokeLinecap="round"
          className="animate-steam"
          style={{ animationDelay: `${i * 0.45}s`, transformOrigin: `${x}px 22px` }}
        />
      ))}
      <path d="M13 27h36v9a18 18 0 0 1-36 0v-9Z" fill={cup} />
      <path d="M49 30h3.5a6.5 6.5 0 0 1 0 13H48" fill="none" stroke={cup} strokeWidth="4" strokeLinecap="round" />
      <rect x="10" y="53" width="42" height="4" rx="2" fill={cup} opacity="0.55" />
    </svg>
  );
}
