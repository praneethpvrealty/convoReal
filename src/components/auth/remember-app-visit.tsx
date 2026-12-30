'use client';

import { useEffect } from 'react';
import { isAppVisit } from '@/lib/auth/app-visit';

export function RememberAppVisit() {
  useEffect(() => {
    isAppVisit();
  }, []);
  return null;
}
