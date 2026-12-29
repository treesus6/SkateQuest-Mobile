import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import ChangelogScreen from '../../screens/ChangelogScreen';
import { changelogService } from '../../lib/changelogService';

const fixture = { id: 'release-1', version: '1.2.3', title: 'Fixture release', body: 'Actual release body', published_at: '2026-12-28T00:00:00Z' };

beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(changelogService, 'subscribeToChangelogs').mockReturnValue({ unsubscribe: jest.fn() });
});

it('shows a failed load, retries, and expands the canonical release body', async () => {
  const fetch = jest.spyOn(changelogService, 'getMostRecentChangelogs')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([fixture]);
  const view = await render(<ChangelogScreen />);
  await waitFor(() => expect(view.getByText('Retry')).toBeTruthy());
  expect(view.queryByText('No release notes yet')).toBeNull();
  await fireEvent.press(view.getByText('Retry'));
  await waitFor(() => expect(view.getByText('Fixture release')).toBeTruthy());
  expect(view.queryByText('Retry')).toBeNull();
  expect(view.queryByText('Actual release body')).toBeNull();
  await fireEvent.press(view.getByText('Fixture release'));
  await waitFor(() => expect(view.getByText('Actual release body')).toBeTruthy());
  expect(fetch).toHaveBeenCalledTimes(2);
}, 20000);

it('shows genuine empty state only for a successful empty response', async () => {
  jest.spyOn(changelogService, 'getMostRecentChangelogs').mockResolvedValue([]);
  const view = await render(<ChangelogScreen />);
  await waitFor(() => expect(view.getByText('No release notes yet')).toBeTruthy());
  expect(view.queryByText('Retry')).toBeNull();
});

it('renders nullable canonical fields without inventing a title, body, or date', async () => {
  jest.spyOn(changelogService, 'getMostRecentChangelogs').mockResolvedValue([{ ...fixture, title: null, body: null, published_at: null }]);
  const view = await render(<ChangelogScreen />);
  await waitFor(() => expect(view.getByText('Release notes')).toBeTruthy());
  expect(view.getByText('Date unavailable')).toBeTruthy();
  expect(view.queryByText(/1970/)).toBeNull();
  await fireEvent.press(view.getByText('Release notes'));
  expect(view.queryByText('Actual release body')).toBeNull();
});
