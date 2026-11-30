'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import React from 'react';
import { Icon, type IconName } from '@/components/svg/Icon';

export interface NavTab {
  href: string;
  label: string;
  icon: IconName;
}

export const APP_TABS: readonly NavTab[] = [
  { href: '/explore', label: 'Explore', icon: 'compass' },
  { href: '/plan', label: 'Plan', icon: 'map' },
  { href: '/trips', label: 'Trips', icon: 'nav' },
  { href: '/profile', label: 'Profile', icon: 'user' },
] as const;

function normalizePathname(pathname: string): string {
  if (pathname === '/') return '/';
  return pathname.replace(/\/+$/, '') || '/';
}

export interface BottomNavProps {
  className?: string;
}

/**
 * Minimal 4-tab bottom navigation bar matching docs/designs/new/travelbuddy.html (<nav>).
 * Only renders on the 4 top-level tab routes (/explore, /plan, /trips, /profile).
 */
export function BottomNav({ className = '' }: BottomNavProps) {
  const pathname = normalizePathname(usePathname() ?? '');
  const isTopLevelTab = APP_TABS.some((tab) => tab.href === pathname);

  if (!isTopLevelTab) {
    return null;
  }

  return (
    <nav
      aria-label="Primary"
      className={`flex-none bg-[var(--bg)] border-t border-[var(--line)] flex px-2 pt-1.5 pb-[max(6px,env(safe-area-inset-bottom))] relative z-[8] ${className}`.trim()}
    >
      {APP_TABS.map((tab) => {
        const isActive = pathname === tab.href;

        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={isActive ? 'page' : undefined}
            className={`relative flex-1 h-[44px] flex flex-col items-center justify-center gap-[2px] text-[10px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tx)] rounded-lg ${
              isActive
                ? 'text-[var(--tx)] font-medium'
                : 'text-[var(--mu)] hover:text-[var(--tx)]'
            }`}
          >
            <Icon name={tab.icon} className="!w-[20px] !h-[20px]" />
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
