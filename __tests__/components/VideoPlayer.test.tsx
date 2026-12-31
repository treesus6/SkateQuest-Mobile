import React from 'react';
import { act, render } from '@testing-library/react-native';
import { Video } from '../../components/VideoPlayer';

const mockPlay = jest.fn();
const mockPause = jest.fn();
const mockRemove = jest.fn();
let mockListener: ((event: { status: string }) => void) | undefined;
const mockPlayer = {
  status: 'idle',
  loop: false,
  muted: false,
  play: mockPlay,
  pause: mockPause,
  addListener: jest.fn((_name: string, listener: typeof mockListener) => {
    mockListener = listener;
    return { remove: mockRemove };
  }),
};
jest.mock('expo-video', () => ({
  useVideoPlayer: (_source: unknown, setup: (player: typeof mockPlayer) => void) => {
    setup(mockPlayer);
    return mockPlayer;
  },
  VideoView: () => {
    const { View } = require('react-native');
    return <View testID="video-surface" />;
  },
}));

const message = 'This clip could not play. Try H.264 MP4.';
describe('opt-in video playback error feedback', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPlayer.status = 'idle';
    mockListener = undefined;
  });

  it('retains playback while loading and displays actionable feedback on an actual player error', async () => {
    const screen = await render(<Video source="https://example.test/clip.mov" shouldPlay errorMessage={message} />);
    expect(screen.getByTestId('video-surface')).toBeTruthy();
    expect(screen.queryByText(message)).toBeNull();
    expect(mockPlay).toHaveBeenCalled();
    await act(() => { mockListener?.({ status: 'loading' }); });
    expect(screen.getByTestId('video-surface')).toBeTruthy();
    await act(() => { mockListener?.({ status: 'error' }); });
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByTestId('video-surface')).toBeNull();
    // Removing the failed video can emit idle; keep feedback until explicit retry.
    await act(() => { mockListener?.({ status: 'idle' }); });
    expect(screen.getByText(message)).toBeTruthy();
    await screen.unmount();
    expect(mockRemove).toHaveBeenCalledTimes(1);
  });

  it('shows an error already present when the listener attaches', async () => {
    mockPlayer.status = 'error';
    const screen = await render(<Video source="https://example.test/clip.mov" errorMessage={message} />);
    expect(screen.getByText(message)).toBeTruthy();
  });

  it('does not change other video consumers without an error message', async () => {
    mockPlayer.status = 'error';
    const screen = await render(<Video source="https://example.test/clip.mp4" />);
    expect(screen.getByTestId('video-surface')).toBeTruthy();
    expect(mockPlayer.addListener).not.toHaveBeenCalled();
  });
});
