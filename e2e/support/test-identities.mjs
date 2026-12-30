export const HARNESS_LOGIN = {
  email: 'claude-e2e-harness@convoreal.com',
  phone: '+919000000001',
  name: 'Claude E2E',
  invitePrefix: 'e2e-',
};

const INVENTORY_PHONE = { A: '+919910', B: '+919920' };

export function inventoryLogin(label, stamp, now) {
  const lower = label.toLowerCase();
  return {
    email: `inventory-${lower}-${stamp}@convoreal-test.invalid`,
    phone: `${INVENTORY_PHONE[label]}${String(now).slice(-6)}`,
    name: `Inventory Agent ${label}`,
    invitePrefix: `e2e-inventory-${lower}-`,
  };
}
