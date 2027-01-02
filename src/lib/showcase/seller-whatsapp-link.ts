export const SELLER_WHATSAPP_MESSAGE =
  'Hi, I want to list my property for sale';

export function sellerListingWhatsAppLink(
  phone: string | null | undefined
): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(SELLER_WHATSAPP_MESSAGE)}`;
}
