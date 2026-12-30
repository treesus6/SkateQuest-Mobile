import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import SessionsScreen from '../../screens/SessionsScreen';

const mockUserRef: { current: { id: string } | null } = { current: { id: 'skater-a' } };
const mockFetchSessions = jest.fn();
const mockRsvp = jest.fn();

jest.mock('../../stores/useAuthStore', () => ({
  useAuthStore: () => ({ user: mockUserRef.current }),
}));
jest.mock('../../lib/useNavigation', () => ({
  useRoute: () => ({ params: {} }),
}));
jest.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRsvp(...args),
    from: (table: string) => ({
      select: () =>
        table === 'skate_sessions'
          ? { gte: () => ({ order: () => mockFetchSessions() }) }
          : { in: () => Promise.resolve({ data: [], error: null }) },
    }),
  },
}));
// RNTL v14 queries host nodes. Surface the refresh handler without reaching
// into FlatList internals or changing the production list.
jest.mock('react-native/Libraries/Components/RefreshControl/RefreshControl', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ onRefresh }: { onRefresh: () => Promise<void> }) =>
      React.createElement('RCTRefreshControl', { testID: 'sessions-refresh', onRefresh }),
  };
});
jest.mock('../../components/ui', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    ScreenFadeIn: ({ children }: { children: React.ReactNode }) =>
      React.createElement(View, null, children),
    AnimatedListItem: ({ children }: { children: React.ReactNode }) =>
      React.createElement(View, null, children),
  };
});

function session(id: string, title: string, creatorId: string) {
  return {
    id,
    title,
    creator_id: creatorId,
    scheduled_time: '2026-11-07T21:00:00.000Z',
    participants: [creatorId],
    max_participants: null,
    spot_id: null,
    spot_name: null,
    description: null,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUserRef.current = { id: 'skater-a' };
});

it('clears the previous account sessions immediately after logout', async () => {
  mockFetchSessions.mockResolvedValue({
    data: [session('session-a', 'Session from account A', 'skater-a')],
    error: null,
  });

  const view = await render(<SessionsScreen />);
  await waitFor(() => expect(view.getByText('Session from account A')).toBeTruthy());

  mockUserRef.current = null;
  await view.rerender(<SessionsScreen />);

  await waitFor(() => expect(view.queryByText('Session from account A')).toBeNull());
});

it('ignores an old account response after switching to a different account', async () => {
  let resolveOld!: (value: unknown) => void;
  mockFetchSessions
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveOld = resolve;
        })
    )
    .mockResolvedValueOnce({
      data: [session('session-b', 'Session from account B', 'skater-b')],
      error: null,
    });

  const view = await render(<SessionsScreen />);
  mockUserRef.current = { id: 'skater-b' };
  await view.rerender(<SessionsScreen />);

  await waitFor(() => expect(view.getByText('Session from account B')).toBeTruthy());

  await act(async () => {
    resolveOld({
      data: [session('session-a', 'Session from account A', 'skater-a')],
      error: null,
    });
  });

  expect(view.getByText('Session from account B')).toBeTruthy();
  expect(view.queryByText('Session from account A')).toBeNull();
});

it('keeps a confirmed RSVP when an older refresh returns but accepts later list reads', async () => {
  const upcoming = {
    ...session('session-rsvp', 'RSVP session', 'skater-b'),
    scheduled_time: new Date(Date.now() + 86_400_000).toISOString(),
  };
  const other = { ...upcoming, id: 'session-other', title: 'Another session' };
  let resolveOldRefresh!: (value: { data: typeof upcoming[]; error: null }) => void;
  mockFetchSessions
    .mockResolvedValueOnce({ data: [upcoming], error: null })
    .mockImplementationOnce(() => new Promise(resolve => { resolveOldRefresh = resolve; }))
    .mockResolvedValueOnce({
      data: [{ ...upcoming, participants: ['skater-a', 'skater-b', 'skater-c'] }],
      error: null,
    });
  mockRsvp.mockResolvedValueOnce({
    data: { is_attending: true, attendee_count: 2 },
    error: null,
  });

  const view = await render(<SessionsScreen />);
  await waitFor(() => expect(view.getByText("I'm In")).toBeTruthy());
  const refresh = () => view.getByTestId('sessions-refresh').props.onRefresh();
  await act(async () => { void refresh(); });
  expect(mockFetchSessions).toHaveBeenCalledTimes(2);

  await fireEvent.press(view.getByText("I'm In"));
  await waitFor(() => expect(view.getByText("I'm Going")).toBeTruthy());
  expect(mockRsvp).toHaveBeenCalledWith('set_session_rsvp', {
    p_session_id: upcoming.id,
    p_attending: true,
  });

  await act(async () => {
    resolveOldRefresh({ data: [upcoming, other], error: null });
  });
  expect(view.getByText('Another session')).toBeTruthy();
  expect(view.getByText("I'm Going")).toBeTruthy();
  expect(view.getByText('2 going')).toBeTruthy();

  await act(async () => { await refresh(); });
  expect(view.getByText('3 going')).toBeTruthy();
  expect(view.queryByText('Another session')).toBeNull();
});
