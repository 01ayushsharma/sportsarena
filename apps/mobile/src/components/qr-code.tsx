import { colors } from '@arena/shared';
import QRCode from 'qrcode';
import { useMemo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';

/** QR rendered as one SVG path (same `qrcode` library as the web app). */
export function QrCode({ value, size, label }: { value: string; size: number; label: string }) {
  const { path, count } = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const n = qr.modules.size;
    let d = '';
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) {
        if (qr.modules.get(row, col)) d += `M${col + 1} ${row + 1}h1v1h-1z`;
      }
    }
    return { path: d, count: n + 2 };
  }, [value]);

  return (
    <Svg
      width={size}
      height={size}
      viewBox={`0 0 ${count} ${count}`}
      accessible
      accessibilityLabel={label}
    >
      <Rect width={count} height={count} fill="#FFFFFF" />
      <Path d={path} fill={colors.primary} />
    </Svg>
  );
}
