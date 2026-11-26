import type { Metadata, Viewport } from 'next';
import { Bricolage_Grotesque, Figtree } from 'next/font/google';
import React from 'react';
import { MobileShell } from '@/components/shell/MobileShell';
import { SvgDefs } from '@/components/svg/SvgDefs';
import { ToastProvider } from '@/components/ui/Toast';
import { AuthProvider } from '@/lib/auth';
import './globals.css';

const bricolage = Bricolage_Grotesque({
  subsets: ['latin'],
  weight: ['500', '700'],
  variable: '--font-bricolage',
  display: 'swap',
});

const figtree = Figtree({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-figtree',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'TravelBuddy · Goa Travel Companion',
  description:
    'Discover places in Goa, build personalized itineraries, and follow live trips.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${bricolage.variable} ${figtree.variable}`}>
      <body>
        <SvgDefs />
        <ToastProvider>
          <AuthProvider>
            <MobileShell>{children}</MobileShell>
          </AuthProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
