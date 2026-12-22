import { describe, expect, it } from 'vitest';
import { claimsCompletedAction, NOTHING_DONE_REPLY } from './honest-reply';

describe('the Helper never claims an action it did not take', () => {
  it('[CPL-035] spots a reply that says something was sent, shared or changed', () => {
    for (const reply of [
      'I have shared the #289, 3115 sqft South East Corner Site in Vijaya Bank Layout with Chetan Kumar via WhatsApp. You can view your ongoing conversations in the Inbox.',
      'I’ve sent the brochure to Ramesh.',
      "Done! I've already scheduled the visit for tomorrow.",
      'I just updated the price to ₹1.5 Cr.',
      'I successfully created the contact.',
      'I cancelled the appointment.',
    ]) {
      expect(claimsCompletedAction(reply), reply).toBe(true);
    }
  });

  it('[CPL-035] leaves guidance about how to do it alone', () => {
    for (const reply of [
      'Open Inventory, tap Share on the listing and pick Chetan Kumar. Nothing is sent until you confirm.',
      'Shared listings appear under Activity once you have sent them.',
      'I can open the Share screen for you.',
      'I will open the share flow. No message is sent until you choose recipients.',
      NOTHING_DONE_REPLY,
    ]) {
      expect(claimsCompletedAction(reply), reply).toBe(false);
    }
  });
});
