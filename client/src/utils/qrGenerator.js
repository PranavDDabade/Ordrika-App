import QRCode from 'qrcode';

export const QR_FOREGROUND_COLORS = [
  { id: 'primary', label: 'Forest green (#173F35)', hex: '#173F35' },
  { id: 'black', label: 'Classic black (#111111)', hex: '#111111' },
  { id: 'charcoal', label: 'Deep charcoal (#242A27)', hex: '#242A27' },
];

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Combines a safe http(s) origin with a backend-issued `/customer/...` QR path.
 */
export function buildScannableTableUrl(customerQrPath, baseOrigin) {
  if (!customerQrPath || typeof customerQrPath !== 'string') return '';
  const trimmedPath = customerQrPath.trim();
  if (!trimmedPath.startsWith('/')) return '';

  const fallbackOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:5173';
  const candidateOrigin = String(baseOrigin || fallbackOrigin).trim().replace(/\/+$/, '');

  if (!/^https?:\/\/[^/\s]+$/i.test(candidateOrigin)) {
    return '';
  }

  return `${candidateOrigin}${trimmedPath}`;
}

/**
 * Generates an ISO/IEC 18004 scannable PNG Data URL for the given table QR URL.
 */
export async function generateQrDataUrl(url, { colorDark = '#173F35', width = 512 } = {}) {
  if (!url || typeof url !== 'string') {
    throw new Error('Valid URL is required to generate QR PNG.');
  }
  return QRCode.toDataURL(url, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width,
    color: {
      dark: colorDark,
      light: '#FFFFFF',
    },
  });
}

/**
 * Generates an ISO/IEC 18004 scannable SVG string for the given table QR URL.
 */
export async function generateQrSvg(url, { colorDark = '#173F35', width = 256 } = {}) {
  if (!url || typeof url !== 'string') {
    throw new Error('Valid URL is required to generate QR SVG.');
  }
  return QRCode.toString(url, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 2,
    width,
    color: {
      dark: colorDark,
      light: '#FFFFFF',
    },
  });
}

export function triggerFileDownload(filename, contentOrDataUrl, mimeType = null) {
  if (typeof document === 'undefined') return;
  let href = contentOrDataUrl;
  let revoke = false;

  if (mimeType) {
    const blob = new Blob([contentOrDataUrl], { type: mimeType });
    href = URL.createObjectURL(blob);
    revoke = true;
  }

  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  if (revoke) {
    URL.revokeObjectURL(href);
  }
}

export function openPrintableTableTent({
  cafeTitle,
  tableNumber,
  area = '',
  printFormat = 'Table tent · A6',
  qrDataUrl,
  brandColor = '#173F35',
}) {
  if (typeof window === 'undefined' || !qrDataUrl) return false;
  const popup = window.open('', '_blank', 'width=520,height=720');
  if (!popup) return false;

  const safeColor = /^#[0-9a-fA-F]{6}$/.test(brandColor) ? brandColor : '#173F35';
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(cafeTitle)} — Table ${escapeHtml(tableNumber)} QR</title>
  <style>
    body { margin: 0; padding: 24px; font-family: system-ui, -apple-system, sans-serif; background: #F8F5EF; color: #242A27; display: flex; justify-content: center; }
    .card { width: 320px; background: #DCE9DF; border-radius: 16px; padding: 32px 24px; text-align: center; box-sizing: border-box; }
    .brand { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: 0.06em; color: ${safeColor}; }
    .tagline { margin: 6px 0 20px; font-size: 13px; color: ${safeColor}; }
    .qr-wrap { background: #FFFFFF; border-radius: 12px; padding: 16px; display: inline-block; }
    .qr-wrap img { display: block; width: 200px; height: 200px; }
    .table-num { margin: 20px 0 4px; font-size: 22px; font-weight: 700; color: ${safeColor}; }
    .cta { margin: 0; font-size: 13px; font-weight: 600; color: ${safeColor}; }
    .meta { margin-top: 14px; font-size: 11px; color: #66716B; }
    @media print { body { background: #FFFFFF; padding: 0; } .card { box-shadow: none; margin: 24px auto; } }
  </style>
</head>
<body>
  <div class="card">
    <p class="brand">${escapeHtml(cafeTitle)}</p>
    <p class="tagline">Good food is a scan away.</p>
    <div class="qr-wrap">
      <img src="${qrDataUrl}" alt="QR Code for Table ${escapeHtml(tableNumber)}" />
    </div>
    <p class="table-num">TABLE ${escapeHtml(tableNumber)}</p>
    <p class="cta">Scan · Order · Enjoy</p>
    <p class="meta">${escapeHtml(area ? `${area} · ` : '')}${escapeHtml(printFormat)}</p>
  </div>
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`;

  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  return true;
}
