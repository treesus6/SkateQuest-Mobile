import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import MapScreen from '../../screens/MapScreen.web';
import { spotsService } from '../../lib/spotsService';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { mapboxAccessToken: 'test' } } },
}));
jest.mock('../../lib/browserLocation', () => ({
  getBrowserLocation: jest.fn().mockResolvedValue({ latitude: 45, longitude: -122 }),
}));
jest.mock('../../lib/spotsService', () => ({
  spotsService: { getNearby: jest.fn().mockResolvedValue({ data: [], error: null }) },
}));
jest.mock('../../lib/logger', () => ({ Logger: { warn: jest.fn(), error: jest.fn() } }));

it('loads the panned area without flying back, and resizes after layout changes', async () => {
  jest.useFakeTimers();
  const handlers: Record<string, (...args: any[]) => void> = {};
  const map = {
    on: jest.fn((event, cb) => {
      handlers[event] = cb;
    }),
    flyTo: jest.fn(),
    resize: jest.fn(),
    remove: jest.fn(),
    getCenter: () => ({ lng: -123, lat: 46 }),
  };
  const marker: any = {};
  for (const method of ['setLngLat', 'setPopup', 'addTo', 'setHTML'])
    marker[method] = jest.fn(() => marker);
  marker.remove = jest.fn();
  const originalWindow = global.window;
  const originalDocument = global.document;
  const originalObserver = global.ResizeObserver;
  let resized: () => void = () => {};
  const disconnect = jest.fn();
  const registerMarkerClick = jest.fn();
  const openWebsite = jest.fn();
  Object.assign(global, {
    window: {
      open: openWebsite,
      mapboxgl: {
        Map: jest.fn(() => map),
        Marker: jest.fn(() => marker),
        Popup: jest.fn(() => marker),
        supported: () => true,
      },
    },
    document: {
      createElement: () => ({
        style: {},
        setAttribute: jest.fn(),
        appendChild: jest.fn(),
        addEventListener: registerMarkerClick,
      }),
    },
    ResizeObserver: jest.fn(callback => {
      resized = callback;
      return { observe: jest.fn(), disconnect };
    }),
  });
  let tree: TestRenderer.ReactTestRenderer | undefined;
  try {
    await act(async () => {
      tree = TestRenderer.create(<MapScreen />, { createNodeMock: () => ({}) });
    });
    expect(marker.setHTML).toHaveBeenCalledWith(
      '<strong>Portal Dimension</strong><br/>Newport, Oregon skatepark — tap the logo to visit.'
    );
    const markerClick = registerMarkerClick.mock.calls.find(([event]) => event === 'click')?.[1];
    expect(markerClick).toBeDefined();
    markerClick({ stopPropagation: jest.fn() });
    expect(openWebsite).toHaveBeenCalledWith('https://portaldimension.com', '_blank', 'noopener,noreferrer');
    map.flyTo.mockClear();
    await act(async () => {
      handlers.moveend();
      jest.advanceTimersByTime(250);
    });
    expect(spotsService.getNearby).toHaveBeenLastCalledWith(46, -123, 50000);
    expect(map.flyTo).not.toHaveBeenCalled();
    act(() => resized());
    expect(map.resize).toHaveBeenCalled();
    act(() => tree?.unmount());
    tree = undefined;
    expect(disconnect).toHaveBeenCalled();
    expect(map.remove).toHaveBeenCalled();
  } finally {
    act(() => tree?.unmount());
    Object.assign(global, {
      window: originalWindow,
      document: originalDocument,
      ResizeObserver: originalObserver,
    });
    jest.useRealTimers();
  }
});
