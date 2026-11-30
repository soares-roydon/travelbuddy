import React from 'react';

export interface MobileShellProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * Mobile-first application shell matching docs/designs/new/travelbuddy.html (#app):
 * full-bleed on mobile screens, centered 430px column with hairline borders on desktop.
 */
export function MobileShell({ children, className = '' }: MobileShellProps) {
  return (
    <div className="h-dvh overflow-hidden w-full bg-[var(--bg2)] md:flex md:justify-center">
      <div
        className={`relative w-full max-w-[430px] mx-auto h-dvh overflow-hidden bg-[var(--bg)] text-[var(--tx)] flex flex-col isolate md:border-x md:border-[var(--line)] ${className}`.trim()}
      >
        {children}
      </div>
    </div>
  );
}
