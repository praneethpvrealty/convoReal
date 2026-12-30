import * as Linking from 'expo-linking';
import {
  Text,
  type GestureResponderEvent,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { parseWhatsAppFormatting } from '@shared/lib/conversations/text-format';
import { memberLinkPath } from '@shared/lib/pulse/internal-view';
import { apiFetch } from '@/lib/api';
import { ENV } from '@/lib/env';
import { haptic } from '@/lib/haptics';
import { useTheme } from '@/lib/theme';

async function openLink(href: string) {
  haptic.tap();
  try {
    const domain = new URL(ENV.apiBaseUrl).hostname.replace(/^www\./, '');
    const path = memberLinkPath(href, domain);
    const url = path
      ? (await apiFetch<{ data: { url: string } }>(`${path}&format=json`)).data
          .url
      : href;
    await Linking.openURL(url);
  } catch {
    haptic.warn();
  }
}

export function FormattedText({
  text,
  style,
  links = false,
  onLongPress,
}: {
  text: string;
  style?: StyleProp<TextStyle>;
  links?: boolean;
  onLongPress?: (event: GestureResponderEvent) => void;
}) {
  const { fonts } = useTheme();
  return (
    <Text style={style}>
      {parseWhatsAppFormatting(text).map(({ href, ...segment }, i) => (
        <Text
          key={i}
          {...(links && href
            ? {
                accessibilityRole: 'link' as const,
                onPress: () => void openLink(href),
                onLongPress,
              }
            : null)}
          style={[
            segment.bold ? { fontFamily: fonts.bold } : null,
            segment.italic ? { fontStyle: 'italic' } : null,
            segment.strike ? { textDecorationLine: 'line-through' } : null,
            segment.mono ? { fontFamily: 'monospace' } : null,
            links && href ? { textDecorationLine: 'underline' } : null,
          ]}
        >
          {segment.text}
        </Text>
      ))}
    </Text>
  );
}
