import React from 'react';

export interface MobileShellProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * Mobile-first application shell matching docs/designs/travelbuddy-redesign.html (.phone):
 * full-bleed on mobile screens, centered 430px column on desktop with subtle border and shadow.
 */
export function MobileShell({ children, className = '' }: MobileShellProps) {
  return (
    <div className="h-dvh overflow-hidden w-full bg-[var(--board)] md:flex md:justify-center">
      <div
        className={`relative w-full max-w-[430px] mx-auto h-dvh overflow-hidden bg-[var(--bg)] text-[var(--tx)] flex flex-col isolate md:border-x md:border-[var(--line)] md:shadow-[var(--sh)] ${className}`.trim()}
      >
        {children}
      </div>
    </div>
  );
}
