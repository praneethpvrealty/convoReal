// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopilotWidget } from './copilot-widget';

const openPanel = vi.fn();
const startLive = vi.fn();
const liveConfig = vi.hoisted(() => ({ enabled: true }));
const copilotState: {
  tourStatus: string;
  activeTour: { steps: { inHelper?: boolean }[] } | null;
  stepIndex: number;
} = { tourStatus: 'idle', activeTour: null, stepIndex: 0 };

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('./copilot-context', () => ({
  useCopilot: () => ({
    panelOpen: false,
    openPanel,
    startLive,
    startTour: vi.fn(),
    ...copilotState,
  }),
}));

vi.mock('@/hooks/useCopilotNudges', () => ({
  useCopilotNudges: () => ({
    nudge: null,
    dismiss: vi.fn(),
    accept: vi.fn(),
  }),
}));

vi.mock('@/hooks/useLocale', () => ({
  useT: () => (key: string) =>
    key === 'copilot.assistant' ? 'AI Assistant' : 'Open the helper',
}));

vi.mock('@/lib/copilot/config', () => ({
  COPILOT_ENABLED: true,
  get COPILOT_LIVE_ENABLED() {
    return liveConfig.enabled;
  },
}));

vi.mock('./copilot-live', () => ({
  CopilotLive: () => <div data-testid="copilot-live" />,
}));

vi.mock('./copilot-panel', () => ({
  CopilotPanel: () => <div data-testid="copilot-panel" />,
}));

describe('CopilotWidget', () => {
  beforeEach(() => {
    openPanel.mockClear();
    startLive.mockClear();
    liveConfig.enabled = true;
    window.localStorage.clear();
    copilotState.tourStatus = 'idle';
    copilotState.activeTour = null;
    copilotState.stepIndex = 0;
  });
  afterEach(cleanup);

  it('renders a labelled launcher above the feedback control', () => {
    render(<CopilotWidget />);

    const launcher = screen.getByRole('button', { name: 'Open the helper' });
    expect(launcher.textContent).toContain('AI Assistant');
    expect(launcher.className).toContain('bottom-40');
    expect(launcher.className).toContain('md:bottom-16');
    expect(launcher.className).toContain('right-4');
    expect(launcher.className).not.toContain('bottom-5');
  });

  it('[CPL-019] steps aside for a tour step on the page', () => {
    copilotState.tourStatus = 'showing';
    copilotState.activeTour = { steps: [{}] };
    render(<CopilotWidget />);

    expect(screen.queryByTestId('copilot-panel')).toBeNull();
  });

  it('[CPL-019] keeps the Helper on screen for a tour step inside it', () => {
    copilotState.tourStatus = 'showing';
    copilotState.activeTour = { steps: [{ inHelper: true }] };
    render(<CopilotWidget />);

    expect(screen.getByTestId('copilot-panel')).toBeTruthy();
  });

  it('[CPL-039] starts Helper Live on a plain click', () => {
    render(<CopilotWidget />);

    fireEvent.click(screen.getByRole('button', { name: 'Open the helper' }));
    expect(startLive).toHaveBeenCalledOnce();
    expect(openPanel).not.toHaveBeenCalled();
  });

  it('[CPL-039] opens the Copilot panel where Live is switched off', () => {
    liveConfig.enabled = false;
    render(<CopilotWidget />);

    fireEvent.click(screen.getByRole('button', { name: 'Open the helper' }));
    expect(openPanel).toHaveBeenCalledOnce();
    expect(startLive).not.toHaveBeenCalled();
  });

  it('[CPL-001] drags the launcher to an edge without opening the Helper and remembers it', () => {
    render(<CopilotWidget />);
    const launcher = screen.getByRole('button', { name: 'Open the helper' });

    fireEvent.pointerDown(launcher, { button: 0, clientX: 600, clientY: 600 });
    fireEvent.pointerMove(launcher, { clientX: 300, clientY: 400 });
    fireEvent.pointerUp(launcher, { clientX: 300, clientY: 400 });
    fireEvent.click(launcher);

    expect(startLive).not.toHaveBeenCalled();
    expect(openPanel).not.toHaveBeenCalled();
    const saved = JSON.parse(
      window.localStorage.getItem('copilot-launcher-placement') ?? 'null'
    );
    expect(saved?.side).toBe('left');
    expect(launcher.style.left).toBe('16px');

    fireEvent.pointerDown(launcher, { button: 0, clientX: 20, clientY: 400 });
    fireEvent.pointerUp(launcher, { clientX: 21, clientY: 400 });
    fireEvent.click(launcher);
    expect(startLive).toHaveBeenCalledOnce();
  });

  it('[CPL-001] pulls a position saved in a taller window back on screen', () => {
    window.localStorage.setItem(
      'copilot-launcher-placement',
      JSON.stringify({ side: 'right', bottom: 5000 })
    );
    render(<CopilotWidget />);
    const launcher = screen.getByRole('button', { name: 'Open the helper' });

    expect(launcher.style.bottom).toBe(`${window.innerHeight - 80 - 48}px`);
    expect(launcher.style.right).toBe('16px');
  });

  it('collapses to an icon-only button once the main content is scrolled and expands back at the top', () => {
    const { container } = render(
      <>
        <main data-testid="main" />
        <CopilotWidget />
      </>
    );
    const main = container.querySelector('main') as HTMLElement;
    const launcher = screen.getByRole('button', { name: 'Open the helper' });
    expect(launcher.textContent).toContain('AI Assistant');

    main.scrollTop = 200;
    fireEvent.scroll(main);
    expect(launcher.textContent).toBe('');
    expect(launcher.className).toContain('w-12');

    main.scrollTop = 0;
    fireEvent.scroll(main);
    expect(launcher.textContent).toContain('AI Assistant');
  });
});
