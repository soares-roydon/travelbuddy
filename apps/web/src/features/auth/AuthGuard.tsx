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
      <div className="flex-1 px-[20px] py-[24px] space-y-4" aria-busy="true" aria-label="Loading account">
        <div className="h-[88px] rounded-[20px] bg-white/70 animate-pulse" />
        <div className="h-[28px] w-40 rounded-lg bg-white/70 animate-pulse" />
        <div className="grid grid-cols-3 gap-[10px]">
          <div className="h-[72px] rounded-[16px] bg-white/70 animate-pulse" />
          <div className="h-[72px] rounded-[16px] bg-white/70 animate-pulse" />
          <div className="h-[72px] rounded-[16px] bg-white/70 animate-pulse" />
        </div>
        <div className="h-[140px] rounded-[16px] bg-white/70 animate-pulse" />
      </div>
    );
  }

  if (status === 'unauthenticated' || !user) {
    return (
      <div className="flex-1 px-[20px] py-[40px] flex flex-col justify-center items-center text-center gap-4">
        <h1 className="text-[22px] font-bold">Sign in to view your profile</h1>
        <p className="text-[14px] text-[var(--ink2)] max-w-[30ch]">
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
