import React from 'react';
import { BottomNav } from '@/components/shell/BottomNav';

export default function TabsLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <div className="flex-1 min-h-0 flex flex-col">{children}</div>
      <BottomNav />
    </>
  );
}
