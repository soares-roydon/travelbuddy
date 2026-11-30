'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import React, { useEffect } from 'react';
import { Button } from '@/components/ui';
import { useAuth } from '@/lib/auth';

export interface AuthGuardProps {
  children: React.ReactNode;
}

/**
 * Protects authenticated profile routes: shows a loading skeleton during boot
 * refresh and redirects unauthenticated visitors to /login?next=<pathname>.
 */
export function AuthGuard({ children }: AuthGuardProps) {
  const { status, user } = useAuth();
  const router = useRouter();
  const pathname = usePathname() || '/profile';

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [status, pathname, router]);

  if (status === 'loading') {
    return (
      <div className="flex-1 px-[20px] py-[24px] space-y-4 bg-[var(--bg)]" aria-busy="true" aria-label="Loading account">
        <div className="h-[72px] rounded-[var(--r)] bg-[var(--bg2)] animate-pulse" />
        <div className="h-[24px] w-40 rounded-lg bg-[var(--bg2)] animate-pulse" />
        <div className="grid grid-cols-3 gap-[8px]">
          <div className="h-[64px] rounded-[var(--r)] bg-[var(--bg2)] animate-pulse" />
          <div className="h-[64px] rounded-[var(--r)] bg-[var(--bg2)] animate-pulse" />
          <div className="h-[64px] rounded-[var(--r)] bg-[var(--bg2)] animate-pulse" />
        </div>
        <div className="h-[140px] rounded-[var(--r)] bg-[var(--bg2)] animate-pulse" />
      </div>
    );
  }

  if (status === 'unauthenticated' || !user) {
    return (
      <div className="flex-1 px-[20px] py-[40px] flex flex-col justify-center items-center text-center gap-4 bg-[var(--bg)] text-[var(--tx)]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/favicon.svg"
          alt=""
          aria-hidden="true"
          className="w-[56px] h-[56px] rounded-[14px] border border-[var(--line)] shadow-sm bg-white"
        />
        <h1 className="text-[20px] font-semibold">Sign in to view your profile</h1>
        <p className="text-[13.5px] text-[var(--mu)] max-w-[30ch]">
          Your trips, reviews, and profile settings are tied to your TravelBuddy account.
        </p>
        <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="w-full max-w-[260px]">
          <Button>Sign in</Button>
        </Link>
      </div>
    );
  }

  return <>{children}</>;
}
