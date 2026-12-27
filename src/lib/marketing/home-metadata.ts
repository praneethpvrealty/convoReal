import type { Metadata } from 'next';
import { BRANDING } from '@/config/branding';

export const MARKETING_HOME_METADATA: Metadata = {
  title: `${BRANDING.name} — AI-Powered WhatsApp Deal Engine & Property Portals`,
  description:
    'ConvoReal is a WhatsApp-first, AI-powered real estate CRM and deal engine connecting buyers, property owners, and agents. Auto-capture leads, manage inventories, match properties, and run campaigns.',
  robots: {
    index: true,
    follow: true,
  },
};
