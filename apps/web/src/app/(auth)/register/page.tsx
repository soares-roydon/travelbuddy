import React, { Suspense } from 'react';
import { RegisterView } from '@/features/auth/RegisterView';

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="flex-1 bg-[var(--salt)]" />}>
      <RegisterView />
    </Suspense>
  );
}
