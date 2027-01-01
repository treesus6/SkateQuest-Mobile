import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import MapScreen from '../../screens/MapScreen.web';
import { spotsService } from '../../lib/spotsService';
import {getBrowserLocation} from '../../lib/browserLocation';
let mockHuntParams:{huntLat?:string;huntLng?:string}={};

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(),setParams:jest.fn() }),useLocalSearchParams:()=>mockHuntParams }));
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
  Object.assign(global, {
    window: {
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
        addEventListener: jest.fn(),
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
    map.flyTo.mockClear();
    await act(async () => {
      handlers.moveend();
      jest.advanceTimersByTime(250);
    });
    expect(spotsService.getNearby).toHaveBeenLastCalledWith(46, -123, 50000);
    expect(map.flyTo).not.toHaveBeenCalled();
    let lateSuccess!: (value:unknown)=>void;
    (getBrowserLocation as jest.Mock).mockReturnValueOnce(new Promise(resolve=>lateSuccess=resolve));
    act(()=>tree?.root.findByProps({label:'Use my location'}).props.onPress());
    const locationCalls=(getBrowserLocation as jest.Mock).mock.calls.length;
    mockHuntParams={huntLat:'45.60',huntLng:'-122.76'};
    await act(async()=>tree?.update(<MapScreen/>));
    expect(spotsService.getNearby).toHaveBeenLastCalledWith(45.6,-122.76,50000);
    expect(map.flyTo).toHaveBeenCalledWith({center:[-122.76,45.6],zoom:12});
    expect(getBrowserLocation).toHaveBeenCalledTimes(locationCalls);
    map.flyTo.mockClear();
    await act(async()=>lateSuccess({latitude:31,longitude:-100}));
    expect(map.flyTo).not.toHaveBeenCalled();
    expect(spotsService.getNearby).toHaveBeenLastCalledWith(45.6,-122.76,50000);
    let lateFailure!: (e:Error)=>void;
    (getBrowserLocation as jest.Mock).mockReturnValueOnce(new Promise((_,reject)=>lateFailure=reject));
    act(()=>tree?.root.findByProps({label:'Use my location'}).props.onPress());
    mockHuntParams={huntLat:'45.55',huntLng:'-122.53'};
    await act(async()=>tree?.update(<MapScreen/>));
    await act(async()=>lateFailure(new Error('Late GPS failure')));
    expect(spotsService.getNearby).toHaveBeenLastCalledWith(45.55,-122.53,50000);
    expect(tree?.root.findAllByProps({children:'Late GPS failure'})).toHaveLength(0);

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
    mockHuntParams={};
    jest.useRealTimers();
  }
});
