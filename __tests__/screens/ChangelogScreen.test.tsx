import React from 'react';
import { StyleSheet } from 'react-native';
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

it('retains the structured notes restored by the compatibility migration', async () => {
  jest.spyOn(changelogService, 'getMostRecentChangelogs').mockResolvedValue([{ ...fixture,
    description: fixture.body, release_notes: 'Additional release note', features: ['New feature'],
    bug_fixes: ['Repair'], known_issues: ['Known issue'], is_critical: true,
  }]);
  const view = await render(<ChangelogScreen />);
  await waitFor(() => expect(view.getByText('Critical')).toBeTruthy());
  await fireEvent.press(view.getByText('Fixture release'));
  await waitFor(() => expect(view.getByText(/Actual release body\s+Additional release note/)).toBeTruthy());
  expect(view.getByText('• New feature')).toBeTruthy();
  expect(view.getByText('• Repair')).toBeTruthy();
  expect(view.getByText('• Known issue')).toBeTruthy();
});

// WCAG 2.2 normal-text contrast: compare actual rendered foreground styles
// to the explicitly dark Card and badge surface, not only a palette constant.
function contrast(foreground: unknown, background: unknown) {
  const luminance = (hex: unknown) => {
    if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) throw new Error('Expected explicit six-digit color');
    const rgb = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255);
    const [r, g, b] = rgb.map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

it('keeps all canonical and structured card text readable on the fixed dark surface', async () => {
  jest.spyOn(changelogService, 'getMostRecentChangelogs').mockResolvedValue([{ ...fixture,
    release_notes: 'Additional release note', features: ['New feature'],
    bug_fixes: ['Repair'], known_issues: ['Known issue'], is_critical: true,
  }]);
  const view = await render(<ChangelogScreen />);
  await waitFor(() => expect(view.getByText('Fixture release')).toBeTruthy());
  await fireEvent.press(view.getByText('Fixture release'));
  await waitFor(() => expect(view.getByText(/Actual release body\s+Additional release note/)).toBeTruthy());
  const card = StyleSheet.flatten(view.getByTestId('changelog-card-1.2.3').props.style);
  expect(card.backgroundColor).toBe('#0F1623');
  expect(card.padding).toBeGreaterThanOrEqual(12);
  expect(card.borderLeftWidth).toBeGreaterThan(1);
  for (const label of ['Fixture release', /December 2[78], 2026/, /Actual release body\s+Additional release note/, 'New Features', 'Bug Fixes', 'Known Issues', '• New feature', '• Repair', '• Known issue']) {
    const color = StyleSheet.flatten(view.getByText(label).props.style).color;
    expect(contrast(color, card.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  }
  for (const [label, id] of [['v1.2.3', 'changelog-version-1.2.3'], ['Critical', 'changelog-critical-1.2.3']]) {
    const badge = view.getByText(label);
    const foreground = StyleSheet.flatten(badge.props.style).color;
    const background = StyleSheet.flatten(view.getByTestId(id).props.style).backgroundColor;
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5);
  }
});
