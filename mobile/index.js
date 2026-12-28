import { startNewTrace } from '@sentry/core';
import { registerRootComponent } from 'expo';
import { Component, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { Sentry } from './lib/monitoring';

const API = 'http://10.0.2.2:9998';
const PHONE = '910000000000';
const POINT = '0.1234567,0.7654321';
const token = (name) => `SYNTH_${name}_TOKEN_`.padEnd(43, 'x');
const GEO = `geo:${POINT}?q=${POINT}(SYNTHPLACE)`;
const WA = `https://wa.me/${PHONE}?text=SYNTHTEXT`;
const SEARCH = `${API}/api/properties?search=SYNTHSEARCH&near_lat=0.1234567&near_lng=0.7654321`;
const PLACE = `${API}/maps/place/SYNTHPLACE/@${POINT},15z?q=SYNTHSEARCH`;
const MIXED = `tel:+${PHONE} ${GEO} /join/${token('JOIN')} ${WA}`;

const get = (url) => fetch(url).then((r) => r.text(), () => undefined);

function xhr(url) {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.onloadend = resolve;
    request.open('GET', url);
    request.send();
  });
}

async function seed() {
  await get(SEARCH);
  await get(`${API}/api/public/deal-share/${token('DEAL')}`);
  await get(
    `${API}/rest/v1/contact_requirement_links?select=*&token=eq.${token('REQ')}`
  );
  await xhr(PLACE);
  console.log(`CANARY_CONSOLE ${MIXED}`);
  console.error(`CANARY_CONSOLE_ERROR GET ${SEARCH} failed`);
  Sentry.addBreadcrumb({
    category: 'navigation',
    message: 'CANARY_NAV',
    data: {
      from: `/deal/${token('DEAL')}`,
      to: '/inventory?search=SYNTHSEARCH&near_lat=0.1234567',
    },
  });
}

async function traces() {
  let sampled = 0;
  for (let i = 0; i < 90; i += 1) {
    await startNewTrace(() =>
      Sentry.startSpan(
        {
          name: `CANARY_TRACE /deal/${token('DEAL')}?search=SYNTHSEARCH`,
          op: 'navigation',
          forceTransaction: true,
          attributes: { 'route.path': `/i/${token('I')}`, 'link.url': WA },
        },
        async (span) => {
          if (span.isRecording()) sampled += 1;
          await get(SEARCH);
          await get(PLACE);
          await get(`${API}/api/invitations/${token('INVITE')}/peek`);
        }
      )
    );
  }
  Sentry.captureMessage(`DIAG traces: ${sampled} of 90 sampled`);
}

const touch = { seen: false, supply: false };

function onTouchStartCapture(event) {
  if (!touch.seen) {
    touch.seen = true;
    Sentry.captureMessage(
      `DIAG touch: internal field is ${typeof event._targetInst}, element handle is ${typeof event.target?.__internalInstanceHandle}`
    );
  }
  if (touch.supply && !event._targetInst) {
    event._targetInst = event.target?.__internalInstanceHandle;
  }
}

function shaped() {
  const label = `Call +${PHONE} SYNTHPLACE`;
  Sentry.addBreadcrumb({
    category: 'touch',
    type: 'user',
    level: 'info',
    message: `Touch event within element: ${label}`,
    data: {
      path: [
        { name: 'ShapedTap', element: 'Pressable', file: 'index.js', label },
        { label: `/deal/${token('DEAL')}` },
      ],
    },
  });
}

const CASES = {
  seed,
  shaped,
  supply: () => {
    touch.supply = true;
  },
  traces,
  geo: () => void Linking.openURL(GEO),
  tel: () => void Linking.openURL(`tel:+${PHONE}`),
  wa: () => void Linking.openURL(WA),
  caught: () =>
    Linking.openURL(GEO).catch((error) => {
      Sentry.captureException(error, { tags: { boundary: 'link' } });
    }),
  capture: () => {
    Sentry.captureException(new Error(`CANARY_CAPTURE ${MIXED}`), {
      extra: { note: `CANARY_EXTRA ${MIXED}`, url: SEARCH },
      tags: { boundary: 'test', route: `/deal/${token('DEAL')}` },
    });
  },
  message: () => {
    Sentry.captureMessage(`CANARY_MESSAGE GET ${SEARCH} failed`);
  },
  reject: () => {
    void Promise.reject(new Error(`CANARY_REJECT ${PLACE} ${MIXED}`));
  },
  throw: () => {
    throw new Error(`CANARY_THROW ${MIXED}`);
  },
  native: () => Sentry.nativeCrash(),
};

class Boundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error) {
    Sentry.captureException(error, { tags: { boundary: 'root' } });
  }
  render() {
    return this.state.failed ? (
      <Text testID="boundary">boundary</Text>
    ) : (
      this.props.children
    );
  }
}

function Screen() {
  const [done, setDone] = useState('ready');
  const [boom, setBoom] = useState(false);
  if (boom) throw new Error(`CANARY_RENDER ${MIXED}`);

  const run = async (name) => {
    await CASES[name]();
    setDone(`done-${name}`);
  };

  return (
    <View style={styles.screen} onTouchStartCapture={onTouchStartCapture}>
      <Text testID="state">{done}</Text>
      <View style={styles.grid}>
        {Object.keys(CASES).map((name) => (
          <Pressable
            key={name}
            testID={`case-${name}`}
            style={styles.button}
            onPress={() => (name === 'throw' ? CASES.throw() : run(name))}
          >
            <Text>{name}</Text>
          </Pressable>
        ))}
        <Pressable
          testID="case-render"
          style={styles.button}
          onPress={() => setBoom(true)}
        >
          <Text>render</Text>
        </Pressable>
        <Pressable
          testID="case-call"
          sentry-label={`Call +${PHONE}`}
          accessibilityLabel={`Call +${PHONE}`}
          style={styles.button}
          onPress={() => setDone('done-call')}
        >
          <Text>{`Call +${PHONE}`}</Text>
        </Pressable>
        <Pressable
          style={styles.button}
          onPress={() => setDone('done-plain')}
        >
          <Text>{`SYNTHPLACE plain`}</Text>
        </Pressable>
      </View>
      <View testID="blank" style={styles.blank} />
    </View>
  );
}

const Root = Sentry.wrap(function App() {
  return (
    <Boundary>
      <Screen />
    </Boundary>
  );
});

const styles = StyleSheet.create({
  screen: { flex: 1, paddingTop: 60, padding: 12, backgroundColor: '#fff' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  button: {
    width: '48%',
    margin: '1%',
    padding: 14,
    backgroundColor: '#ddd',
  },
  blank: { flex: 1, minHeight: 80, backgroundColor: '#eee' },
});

registerRootComponent(Root);
