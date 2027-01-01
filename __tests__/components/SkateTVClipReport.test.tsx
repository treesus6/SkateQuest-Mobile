import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { SkateTVClipReport } from '../../components/SkateTVClipReport';
import { moderationService } from '../../lib/moderationService';

jest.mock('../../lib/moderationService', () => ({ moderationService: { reportSkateTVClip: jest.fn() } }));
const report = moderationService.reportSkateTVClip as jest.Mock;
const clip = { id: 'clip', user_id: 'uploader', title: 'A real clip' };

beforeEach(() => report.mockReset());

it('does not expose a self report or a report without an actor', async () => {
  const view = await render(<SkateTVClipReport actorId="uploader" clip={clip} />);
  expect(view.queryByText('Report clip')).toBeNull();
  await view.rerender(<SkateTVClipReport actorId="" clip={clip} />);
  expect(view.queryByText('Report clip')).toBeNull();
});

it('cancels, retries an unconfirmed report, and only announces verified success', async () => {
  report.mockRejectedValueOnce(new Error('wrong clip')).mockResolvedValueOnce('report');
  const view = await render(<SkateTVClipReport actorId="viewer" clip={clip} />);
  await fireEvent.press(view.getByText('Report clip'));
  await fireEvent.press(view.getByText('Cancel report'));
  expect(report).not.toHaveBeenCalled();
  await fireEvent.press(view.getByText('Report clip'));
  await fireEvent.press(view.getByText('Spam'));
  await fireEvent.changeText(view.getByLabelText('Report details'), 'Synthetic example');
  await fireEvent.press(view.getByText('Submit clip report'));
  await waitFor(() => expect(view.getByText(/could not be confirmed/)).toBeTruthy());
  expect(view.queryByText(/Clip report confirmed/)).toBeNull();
  await fireEvent.press(view.getByText('Submit clip report'));
  await waitFor(() => expect(view.getByText(/Clip report confirmed/)).toBeTruthy());
  expect(report).toHaveBeenCalledWith('viewer', clip, 'spam', 'Synthetic example');
  expect(report).toHaveBeenCalledTimes(2);
});
