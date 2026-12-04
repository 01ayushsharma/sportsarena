import type { MetadataRoute } from 'next';
import { colors } from '@arena/shared';

// Installable PWA so customers can book without the Play Store (README §21).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Sports Arena',
    short_name: 'Sports Arena',
    description: 'Book badminton courts in Chhindwara.',
    lang: 'en-IN',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: colors.primary,
    theme_color: colors.primary,
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
