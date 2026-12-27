import { contactPhone } from '../format/phone';

export interface QuickAddInput<C extends string = string> {
  name: string;
  secondName?: string;
  nameTag?: string;
  phone: string;
  email?: string;
  classification: C;
}

export interface QuickAddPayload<C extends string = string> {
  name: string;
  second_name?: string | null;
  name_tag: string | null;
  phone: string | null;
  email: string | null;
  classification: C;
}

export interface QuickAddedContact {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  name_tag: string | null;
  classification: string;
}

export function quickAddContactPayload<C extends string>(
  input: QuickAddInput<C>,
  countryCode = '91'
): { error: string } | { payload: QuickAddPayload<C> } {
  const name = input.name.trim();
  if (!name) return { error: 'Enter the contact’s name' };
  const cleanPhone = input.phone.trim()
    ? contactPhone(input.phone, countryCode)
    : null;
  const cleanEmail = (input.email ?? '').trim().toLowerCase();
  if (input.phone.trim() && !cleanPhone) {
    return {
      error: 'Enter a valid phone number (e.g. 9900277111 or +919900277111)',
    };
  }
  if (!cleanPhone && !cleanEmail) {
    return { error: 'Add a phone number or an email' };
  }
  if (cleanEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
    return { error: 'Enter a valid email address' };
  }
  return {
    payload: {
      name,
      ...(input.secondName === undefined
        ? {}
        : { second_name: input.secondName.trim() || null }),
      name_tag: (input.nameTag ?? '').trim() || null,
      phone: cleanPhone,
      email: cleanEmail || null,
      classification: input.classification,
    },
  };
}

export function quickAddPrefill(query: string): {
  name: string;
  phone: string;
  email: string;
} {
  const text = query.trim();
  if (!text) return { name: '', phone: '', email: '' };
  if (/^[^@\s]+@[^@\s]+$/.test(text)) {
    return { name: '', phone: '', email: text };
  }
  if (/^\+?[\d\s().-]+$/.test(text) && text.replace(/\D/g, '').length >= 4) {
    return { name: '', phone: text, email: '' };
  }
  return { name: text, phone: '', email: '' };
}

export function quickAddLabel(query: string): string {
  const text = query.trim();
  return text ? `Add “${text}” as a new contact` : 'Add a new contact';
}

export function quickAddedContact(
  id: string,
  payload: QuickAddPayload
): QuickAddedContact {
  return {
    id,
    name: payload.name,
    phone: payload.phone,
    email: payload.email,
    name_tag: payload.name_tag,
    classification: payload.classification,
  };
}
