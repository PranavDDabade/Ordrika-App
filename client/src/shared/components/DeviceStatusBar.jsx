export default function DeviceStatusBar() {
  return (
    <header
      aria-label="Device status"
      className="w-full bg-background px-5 py-5 flex items-start justify-between gap-2 shrink-0"
    >
      <span className="font-sans font-semibold text-[14px] leading-[20px] text-text whitespace-nowrap">
        9:41
      </span>
      <span className="font-sans font-normal text-[12px] leading-[18px] text-text whitespace-pre">
        {'5G  ·  100%'}
      </span>
    </header>
  );
}
