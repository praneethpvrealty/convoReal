import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ClearableTextInput } from '@/components/ui';
import { scrollMark } from '@/lib/copilot-live';
import { useTheme } from '@/lib/theme';
import { LIVE_MAX_MESSAGE_CHARS } from '@shared/lib/copilot/live/protocol';

const CLOSED_HEIGHT = 96;
const OPEN_HEIGHT = 216;

export function LiveTextBox({
  value,
  onChangeText,
  onSubmit,
  open,
  onTouch,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onSubmit: () => void;
  open: boolean;
  onTouch: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const [view, setView] = useState(0);
  const [content, setContent] = useState(0);
  const [offset, setOffset] = useState(0);
  const mark = scrollMark(view, content, offset);

  return (
    <View style={styles.box}>
      <ClearableTextInput
        autoFocus={!value}
        multiline
        submitBehavior="submit"
        value={value}
        onChangeText={onChangeText}
        onFocus={onTouch}
        onLayout={(event) => setView(event.nativeEvent.layout.height)}
        onContentSizeChange={(event) =>
          setContent(event.nativeEvent.contentSize.height)
        }
        onScroll={(event) => setOffset(event.nativeEvent.contentOffset.y)}
        maxLength={LIVE_MAX_MESSAGE_CHARS}
        placeholder="Type what you want done"
        placeholderTextColor={colors.textFaint}
        accessibilityLabel="Task for the Helper"
        returnKeyType="send"
        onSubmitEditing={onSubmit}
        style={[
          styles.input,
          {
            color: colors.text,
            fontFamily: f.regular,
            maxHeight: open ? OPEN_HEIGHT : CLOSED_HEIGHT,
          },
        ]}
      />
      {mark ? (
        <View
          pointerEvents="none"
          style={[styles.mark, { backgroundColor: colors.primary, ...mark }]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flex: 1, minWidth: 0 },
  input: {
    fontSize: 15,
    lineHeight: 21,
    paddingVertical: 6,
    textAlignVertical: 'top',
  },
  mark: { position: 'absolute', right: 0, width: 3, borderRadius: 2 },
});
