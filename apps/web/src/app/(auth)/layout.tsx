import React from 'react';

export default function AuthLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <div className="flex-1 min-h-0 flex flex-col">{children}</div>;
}
