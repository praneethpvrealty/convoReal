import { describe, expect, it } from 'vitest';
import { matchTourIntent } from './intent';
import { TOURS, getTour, tourSupportsMobile, tourWebEntryRoute } from './tours';

describe('tour registry invariants', () => {
  it('has unique tour ids', () => {
    const ids = TOURS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every tour has at least 2 steps and complete metadata', () => {
    for (const tour of TOURS) {
      expect(tour.steps.length, tour.id).toBeGreaterThanOrEqual(2);
      expect(tour.title, tour.id).toBeTruthy();
      expect(tour.description, tour.id).toBeTruthy();
      expect(tour.triggers.length, tour.id).toBeGreaterThan(0);
    }
  });

  it('every step has a target, title, body and valid advanceOn', () => {
    for (const tour of TOURS) {
      for (const step of tour.steps) {
        const label = `${tour.id}/${step.target}`;
        expect(step.target, label).toBeTruthy();
        expect(step.title, label).toBeTruthy();
        expect(step.body, label).toBeTruthy();
        expect(['click-target', 'next', 'route-change'], label).toContain(
          step.advanceOn
        );
        expect(step.route.startsWith('/'), label).toBe(true);
      }
    }
  });

  it('the first step of every tour is reachable from anywhere', () => {
    // Tours can start on any page — step 1 must prefix-match '/' so
    // the engine never immediately declares the tour "lost".
    for (const tour of TOURS) {
      const first = tour.steps[0];
      expect(first.routeMatch, tour.id).toBe('prefix');
      expect(first.route, tour.id).toBe('/');
    }
  });

  it('no step is both a Next-button step and a skippable nav step', () => {
    for (const tour of TOURS) {
      for (const step of tour.steps) {
        if (step.advanceOn === 'next') {
          expect(
            step.skipIfNextRouteActive,
            `${tour.id}/${step.target}`
          ).toBeFalsy();
        }
      }
    }
  });

  it('skipIfNextRouteActive steps always have a next step', () => {
    for (const tour of TOURS) {
      tour.steps.forEach((step, i) => {
        if (step.skipIfNextRouteActive) {
          expect(tour.steps[i + 1], `${tour.id}[${i}]`).toBeDefined();
        }
      });
    }
  });

  it('getTour resolves ids and rejects unknowns', () => {
    expect(getTour('add-contact')?.id).toBe('add-contact');
    expect(getTour('nope')).toBeUndefined();
  });

  it('mobile steps are complete wherever a tour declares them', () => {
    const mobileCapable = TOURS.filter((t) => t.mobileSteps?.length);
    expect(mobileCapable.length).toBeGreaterThan(0);
    for (const tour of mobileCapable) {
      for (const step of tour.mobileSteps!) {
        const label = `${tour.id}/${step.target}`;
        expect(step.screen.startsWith('/'), label).toBe(true);
        expect(step.target, label).toBeTruthy();
        expect(step.title, label).toBeTruthy();
        expect(step.body, label).toBeTruthy();
        expect(['press-target', 'next'], label).toContain(step.advanceOn);
      }
    }
  });

  it('tourSupportsMobile reflects mobileSteps', () => {
    expect(tourSupportsMobile('add-contact')).toBe(true);
    expect(tourSupportsMobile('connect-whatsapp')).toBe(false);
    expect(tourSupportsMobile('nope')).toBe(false);
  });

  it('desktop-only tours resolve a real web entry route', () => {
    for (const tour of TOURS) {
      const route = tourWebEntryRoute(tour);
      expect(route.startsWith('/'), tour.id).toBe(true);
      expect(route, tour.id).not.toBe('/');
    }
  });
});

describe('Helper commands tour [CPL-019]', () => {
  const tour = getTour('helper-commands')!;

  it.each([
    'How do I use voice commands?',
    'how can I talk to the helper',
    'helper ko bol kar kaise use karu',
    'how do I tell the helper to add a listing',
    'Can I give the assistant commands with my voice?',
  ])('[CPL-019] starts the tour for "%s"', (message) => {
    expect(matchTourIntent(message)).toBe('helper-commands');
  });

  it.each([
    'How do I set up a voice campaign?',
    'how do I schedule a site visit',
    'How do I add a contact?',
  ])('[CPL-019] leaves "%s" to its own tour', (message) => {
    expect(matchTourIntent(message)).not.toBe('helper-commands');
  });

  it('[CPL-019] points at the Helper mic and composer on web and the Helper button on mobile', () => {
    expect(tour.steps.every((step) => step.inHelper)).toBe(true);
    expect(tour.steps.map((step) => step.target)).toEqual([
      'copilot-mic',
      'copilot-composer',
      'copilot-composer',
    ]);
    expect(tour.mobileSteps?.map((step) => step.target)).toEqual([
      'copilot-button',
      'copilot-button',
    ]);
    expect(tour.mobileSteps?.at(-1)?.advanceOn).toBe('press-target');
  });
});
