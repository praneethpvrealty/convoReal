import { usePreventRemove } from 'expo-router/react-navigation';

import type { DialogSpec } from '@/components/app-dialog';

export function useDiscardGuard(
  dirty: boolean,
  dialog: { show: (spec: DialogSpec) => void; close: () => void }
) {
  return usePreventRemove(dirty, ({ repeat }) => {
    dialog.show({
      title: 'Discard changes?',
      message: 'Your edits on this screen have not been saved.',
      actions: [
        { label: 'Keep editing', variant: 'muted', onPress: dialog.close },
        {
          label: 'Discard',
          variant: 'destructive',
          onPress: () => {
            dialog.close();
            repeat();
          },
        },
      ],
    });
  });
}
