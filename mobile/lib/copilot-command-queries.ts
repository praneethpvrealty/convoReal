const ALWAYS = [
  'appointments',
  'todos',
  'overview',
  'focus',
  'contact-appointments',
  'home-widget',
];

/** The lists and screens a saved Helper change can show up on. */
export function commandQueryKeys(type: string): string[] {
  const records =
    type === 'update_property' || type === 'create_property'
      ? ['properties', 'property', 'property-edit']
      : type === 'update_contact' || type === 'create_contact'
        ? ['contacts', 'contact', 'contact-counts']
        : [];
  return [...records, ...ALWAYS];
}
