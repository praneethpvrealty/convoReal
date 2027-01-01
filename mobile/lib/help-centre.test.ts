import { expect, it, vi } from 'vitest';

vi.mock('./env', () => ({ ENV: { apiBaseUrl: 'https://app.test' } }));
vi.mock('expo-web-browser', () => ({ openBrowserAsync: vi.fn() }));

import { helpCentreUrl } from './help-centre';

it('[ACC-016] tags the Help Centre link as an app visit', () => {
  expect(helpCentreUrl()).toBe(
    'https://app.test/help?utm_source=mobile_app&utm_medium=help'
  );
});
