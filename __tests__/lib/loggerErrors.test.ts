import { Logger } from '../../lib/logger';
import { ServiceError } from '../../lib/serviceError';


jest.mock('react-native-logs', () => ({
  logger: { createLogger: jest.fn(() => ({ error: jest.fn() })) },
  consoleTransport: jest.fn(),
}));
const mockError = (require('react-native-logs').logger.createLogger as jest.Mock).mock.results[0].value.error;
it('preserves machine codes and classifies a blank backend error without leaking sensitive values', () => {
  const cause = { code: 'PGRST205', message: '', details: 'private@example.invalid', token: 'secret-sample' };
  Logger.error('operation failed', new ServiceError('Failed to fetch', 'NOTIFICATIONS_GET_FAILED', cause));
  const data = mockError.mock.calls[0][1];
  expect(data.error).toMatchObject({ code: 'NOTIFICATIONS_GET_FAILED', cause: { code: 'PGRST205', category: 'empty-message' } });
  expect(JSON.stringify(data)).not.toContain('private@example.invalid');
  expect(JSON.stringify(data)).not.toContain('secret-sample');
});
it('does not dump raw error text or tokens when classifying network failures', () => {
  Logger.error('operation failed', { message: 'Network request failed: private@example.invalid', access_token: 'secret-sample' }, { email: 'private@example.invalid', api_key: 'secret-sample' });
  const data = mockError.mock.calls[1][1];
  expect(data.error).toMatchObject({ category: 'network' });
  expect(JSON.stringify(data)).not.toContain('private@example.invalid');
  expect(JSON.stringify(data)).not.toContain('secret-sample');
});
