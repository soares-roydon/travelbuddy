'use client';

import React from 'react';

export interface BottomSheetProps {
  children: React.ReactNode;
  header?: React.ReactNode;
  open?: boolean;
  onClose?: () => void;
  /** 'docked' renders above the bottom nav (Discover/Live Trip); 'modal' overlays the full viewport */
  mode?: 'docked' | 'modal';
  className?: string;
  ariaLabel?: string;
}

/**
 * Mobile bottom sheet matching docs/designs/tokens.css (.sheet).
 */
export function BottomSheet({
  children,
  header,
  open = true,
  onClose,
  mode = 'docked',
  className = '',
  ariaLabel,
}: BottomSheetProps) {
  if (!open) return null;

  const sheetBody = (
    <div
      role={mode === 'modal' ? 'dialog' : undefined}
      aria-modal={mode === 'modal' ? true : undefined}
      aria-label={ariaLabel}
      className={`bg-white rounded-t-[26px] shadow-[0_-10px_30px_-10px_rgba(16,32,80,0.4)] pt-2 flex flex-col ${
        mode === 'modal'
          ? 'w-full max-w-[430px] max-h-[85dvh] pb-6'
          : 'relative z-[6]'
      } ${className}`.trim()}
    >
      <div className="w-[38px] h-[4px] rounded-[2px] bg-[#CBD4E6] mx-auto mb-[10px] flex-none" />
      {header ? <div className="px-5 pb-2 flex-none">{header}</div> : null}
      <div className="px-5 flex-1 min-h-0 overflow-y-auto no-scrollbar">{children}</div>
    </div>
  );

  if (mode === 'modal') {
    return (
      <div
        className="fixed inset-0 z-40 flex items-end justify-center bg-[#14213D]/40"
        onClick={(e) => {
          if (e.target === e.currentTarget && onClose) onClose();
        }}
      >
        {sheetBody}
      </div>
    );
  }

  return sheetBody;
}
