import {
  Text,
  type GestureResponderEvent,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { parseWhatsAppFormatting } from '@shared/lib/conversations/text-format';
import { chatLinkDomain, openChatLink } from '@/lib/open-link';
import { useTheme } from '@/lib/theme';
import { useAppConfig } from '@/lib/use-app-config';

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
  const baseDomain = chatLinkDomain(useAppConfig());
  return (
    <Text style={style}>
      {parseWhatsAppFormatting(text).map(({ href, ...segment }, i) => (
        <Text
          key={i}
          {...(links && href
            ? {
                accessibilityRole: 'link' as const,
                onPress: () => void openChatLink(href, baseDomain),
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
