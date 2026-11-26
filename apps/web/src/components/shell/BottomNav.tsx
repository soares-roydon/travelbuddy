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
  { href: '/plan', label: 'Plan', icon: 'route' },
  { href: '/trips', label: 'Trips', icon: 'bookmark' },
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
 * 4-tab bottom navigation bar matching docs/designs/tokens.css (.tabbar).
 * Only renders on the 4 strict top-level tab routes (/explore, /plan, /trips, /profile).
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
      className={`flex-none h-[74px] bg-white border-t border-[var(--line)] flex px-[6px] pt-[8px] pb-[max(12px,env(safe-area-inset-bottom))] relative z-[8] ${className}`.trim()}
    >
      {APP_TABS.map((tab) => {
        const isActive = pathname === tab.href;

        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={isActive ? 'page' : undefined}
            className={`flex-1 flex flex-col items-center gap-[3px] text-[11.5px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--mango)] rounded-xl ${
              isActive ? 'text-[var(--azul)]' : 'text-[var(--ink3)] hover:text-[var(--ink2)]'
            }`}
          >
            <span
              className={`w-[58px] h-[28px] rounded-[14px] grid place-items-center transition-colors ${
                isActive ? 'bg-[var(--azul-t)]' : ''
              }`}
            >
              <Icon name={tab.icon} size="md" />
            </span>
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
