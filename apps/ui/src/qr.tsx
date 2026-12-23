// SPDX-License-Identifier: AGPL-3.0-only
import encodeQR from 'qr';

/** Black on white in dark mode too, since not every camera reads it the other way round. */
export function QrCode({ text }: { text: string }) {
  const rows = encodeQR(text, 'raw', { border: 4 });
  const dots = rows.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')));
  return (
    <svg
      viewBox={`0 0 ${rows.length} ${rows.length}`}
      role="img"
      aria-label="QR code of the text below"
      shapeRendering="crispEdges"
      className="w-full max-w-72 self-center rounded-[10px] bg-white"
    >
      <path d={dots.join('')} fill="#000" />
    </svg>
  );
}
