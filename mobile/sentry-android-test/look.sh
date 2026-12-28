#!/bin/bash
cd node_modules
R=@sentry/react-native/dist/js
C=$(find . -path '*@sentry/core/package.json' -not -path '*/build/*' | head -3); grep -H -m1 '"version"' $C
C=$(dirname "$(head -1 <<<"$C")")/build/cjs; [ -d "$C" ] || C=$(dirname "$(dirname "$C")")/build
echo "core at $C"
echo '##### touchevents'; sed -n '/^const getTouchCategory\|^const DEFAULT/,/_onTouchStart(/p' $R/touchevents.js | head -170
echo '##### touched component info'; sed -n '/^function getTouchedComponentInfo/,/^}/p;/^function getComponentName/,/^}/p;/^function getSpanAttributes/,/^}/p;/^function getSentryLabel\|^function getLabelValue/,/^}/p' $R/touchevents.js
echo '##### wrap'; sed -n '/^export function wrap/,/^}/p' $R/sdk.js
echo '##### core sampling'; F=$(find "$C" -name 'trace.js' -path '*tracing*' | head -1); echo "$F"
sed -n '/^function startSpan(/,/^}/p;/^function _startRootSpan/,/^}/p;/^function createChildOrRootSpan/,/^}/p;/^function startNewTrace\|^const startNewTrace/,/^}/p' "$F"
echo '##### _targetInst in React Native'; grep -rnl '_targetInst' react-native/Libraries react-native/src 2>/dev/null | head -20
grep -rnE '_targetInst' react-native/Libraries/Renderer/implementations/ReactFabric-prod.js react-native/src/private 2>/dev/null | head -40
echo '##### rejection delay'; grep -rnE 'setTimeout|matchWhitelist|2000' promise/setimmediate/rejection-tracking.js | head; grep -rn 'enablePromiseRejectionTracker\|onUnhandled' $R/integrations/reactnativeerrorhandlers*.js | head
echo '##### transaction drops'; grep -rnE "recordDroppedEvent|sampled = false|_sampled = false|isRootSpan|ignoreEmpty|dropped" $R/tracing/*.js | head -40
