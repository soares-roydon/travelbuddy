import React, { Suspense } from 'react';
import { LoginView } from '@/features/auth/LoginView';

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="flex-1 bg-[var(--salt)]" />}>
      <LoginView />
    </Suspense>
  );
}
