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

  it('[CPL-035] spots a reply that says something was noted, saved or selected', () => {
    for (const reply of [
      'I have noted your availability from 10 am to 5 pm. You can now schedule your site visits or meetings for these times using the calendar.',
      'I have selected that property for you. Would you like me to send a broadcast message to these contacts using a template?',
      'I’ve saved your preference.',
      "I've also recorded the call against Ramesh.",
      'I logged the visit for you.',
      'I have stored the budget on the contact.',
      'I have registered your interest in this property.',
      'I have now chosen the three closest buyers.',
      'I picked the Duo City listing for the broadcast.',
      'I have set your working hours to 10 am to 5 pm.',
      "I've set up the reminder.",
      'I have applied the filter.',
    ]) {
      expect(claimsCompletedAction(reply), reply).toBe(true);
    }
  });

  it('[CPL-035] spots a reply that says a card was prepared', () => {
    for (const reply of [
      'I have prepared the site visit for Mr. Mohan Rao on January 4th at 11:00 a.m. Please confirm the details on the card to save this to your calendar.',
      'I’ve drafted the meeting for Friday. Review the card and press Save.',
      'I have put together a card for the follow-up call.',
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
      'I have not saved anything. Add your hours under Settings, then press Save.',
      'I have saved nothing yet. Open Settings and tap Save to store your hours.',
      'I’ve sent nothing. Pick the contacts and press Send.',
      'I cannot note your availability here. Nothing is saved until you confirm.',
      'Once you have selected the property, press Share and pick the contacts.',
      'Saved filters appear at the top of Contacts after you have set them.',
      'I have set out the steps below.',
      'I have prepared a message you can copy: "The flat is still available."',
      'Say "Site visit with Ramesh tomorrow at 5 pm" and I will show a card. Nothing is saved until you confirm the card.',
      'I have drafted a reply for you. Open the contact card to send it.',
      NOTHING_DONE_REPLY,
    ]) {
      expect(claimsCompletedAction(reply), reply).toBe(false);
    }
  });
});
