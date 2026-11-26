import React from 'react';

export interface MobileShellProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * Mobile-first application shell: full-bleed on mobile screens,
 * centered 430px phone column on desktop viewports.
 */
export function MobileShell({ children, className = '' }: MobileShellProps) {
  return (
    <div className="min-h-dvh w-full bg-[#E2E8F2] md:flex md:justify-center">
      <div
        className={`relative w-full max-w-[430px] mx-auto min-h-dvh bg-[var(--salt)] text-[var(--ink)] flex flex-col isolate md:shadow-[0_0_0_1px_var(--line),0_20px_50px_-20px_rgba(16,32,80,0.25)] ${className}`.trim()}
      >
        {children}
      </div>
    </div>
  );
}
