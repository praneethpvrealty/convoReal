import { describe, expect, it } from 'vitest';

import { offersPropertyToSell } from '@/lib/ai/seller-intake';
import {
  SELLER_WHATSAPP_MESSAGE,
  sellerListingWhatsAppLink,
} from './seller-whatsapp-link';

describe('[PRP-107] the website opens a selling message on WhatsApp', () => {
  it('prefills a message the seller intake answers', () => {
    expect(offersPropertyToSell(SELLER_WHATSAPP_MESSAGE)).toBe(true);
    expect(sellerListingWhatsAppLink('+91 80000 00001')).toBe(
      `https://wa.me/918000000001?text=${encodeURIComponent(SELLER_WHATSAPP_MESSAGE)}`
    );
  });

  it('gives no link without a business number', () => {
    expect(sellerListingWhatsAppLink(null)).toBeNull();
    expect(sellerListingWhatsAppLink('')).toBeNull();
  });
});
