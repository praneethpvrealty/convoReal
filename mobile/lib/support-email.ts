import { Linking } from 'react-native';

import { SUPPORT_EMAIL } from '@shared/config/support';

export { SUPPORT_EMAIL };

export function openSupportEmail(): Promise<void> {
  return Linking.openURL(`mailto:${SUPPORT_EMAIL}`).then(() => undefined);
}
