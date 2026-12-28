#!/bin/bash
show() {
  echo "######## $1 core $(grep -m1 '"version"' "$1/package.json")"
  cd "$1" || return
  f=$(find build -name 'dynamicSamplingContext.js' -not -path '*/esm/*' | head -1); [ -n "$f" ] || f=$(find build -name 'dynamicSamplingContext.js' | head -1)
  echo "## $f"; sed -n '/^function getDynamicSamplingContextFromSpan/,/^}/p;/^function getDynamicSamplingContextFromScope/,/^}/p' "$f"
  echo '## where createDsc is used'; grep -rnE "createDsc" build --include='*.js' --include='*.d.ts' | grep -v '\.map' | cut -c1-220 | head -14
  echo '## who builds envelope trace headers'; grep -rnE "trace: (dsc|dynamicSamplingContext)|dynamicSamplingContext" build --include='*.js' | grep -v '/esm/' | cut -c1-200 | head -20
  echo '## Integration type'; f=$(find build -name 'integration.d.ts' -path '*types*' | grep -v 'types-ts3' | head -1); sed -n '/export interface Integration /,/^}/p' "$f" | grep -v '\*'
  echo '## merging integrations'; f=$(find build -name 'integration.js' -not -path '*/esm/*' | head -1); sed -n '/^function getIntegrationsToSetup/,/^}/p' "$f"
  cd - > /dev/null || return
}
show node_modules/@sentry/core
show ../node_modules/@sentry/core
echo '######## react native init'; grep -nE "integrations|safeFactory" node_modules/@sentry/react-native/dist/js/sdk.js | head
grep -rnE "createDsc" node_modules/@sentry/react-native/dist/js --include='*.js' | head
echo '######## next init'; for f in $(find ../node_modules/@sentry/nextjs/build/cjs -path '*server/index.js' -o -path '*client/index.js' -o -path '*edge/index.js' | head -4); do echo "## $f"; grep -nE "integrations|Integrations" "$f" | cut -c1-180 | head -12; done
grep -nE '"(node|browser|edge-light|import|require|default)"' ../node_modules/@sentry/nextjs/package.json | head -20
