import { beforeEach, expect, it, vi } from 'vitest';

const { hooks, registerDevice, rememberPushToken } = vi.hoisted(() => ({
  hooks: {
    ref: undefined as { current: unknown } | undefined,
    deps: undefined as unknown[] | undefined,
  },
  registerDevice: vi.fn(async () => {}),
  rememberPushToken: vi.fn(),
}));

vi.mock('react', () => ({
  useRef: (initial: unknown) => (hooks.ref ??= { current: initial }),
  useEffect: (effect: () => void, deps: unknown[]) => {
    if (hooks.deps?.every((dep, i) => dep === deps[i])) return;
    hooks.deps = deps;
    effect();
  },
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-constants', () => ({
  default: { easConfig: { projectId: 'project' } },
}));
vi.mock('expo-device', () => ({ isDevice: true }));
vi.mock('expo-notifications', () => ({
  setNotificationHandler: () => {},
  getPermissionsAsync: async () => ({ status: 'granted' }),
  getExpoPushTokenAsync: async () => ({ data: 'ExponentPushToken[phone]' }),
}));
vi.mock('./api', () => ({ registerDevice }));
vi.mock('./phone-sign-out', () => ({ rememberPushToken }));
vi.mock('./theme', () => ({ brand: { violet: '#000' } }));

const render = async (signedIn: boolean) => {
  const { usePushRegistration: register } = await import('./push');
  register(signedIn);
  await vi.dynamicImportSettled();
  await new Promise((resolve) => setTimeout(resolve));
};

beforeEach(() => {
  hooks.ref = undefined;
  hooks.deps = undefined;
  registerDevice.mockClear();
  rememberPushToken.mockClear();
});

it('[ACC-047] registers once while signed in', async () => {
  await render(false);
  expect(registerDevice).not.toHaveBeenCalled();
  await render(true);
  await render(true);
  expect(registerDevice).toHaveBeenCalledTimes(1);
});

it('[ACC-047] registers again when somebody signs in without restarting the app', async () => {
  await render(true);
  await render(false);
  await render(true);
  expect(registerDevice).toHaveBeenCalledTimes(2);
});

it('[ACC-026] tells sign-out which phone this is before registering it', async () => {
  registerDevice.mockRejectedValueOnce(new Error('answer lost'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await render(true);
  expect(rememberPushToken).toHaveBeenCalledWith('ExponentPushToken[phone]');
});
