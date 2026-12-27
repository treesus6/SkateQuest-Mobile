import { notificationsService } from '../../lib/notificationsService';
import { supabase } from '../../lib/supabase';
import { Logger } from '../../lib/logger';

const from = supabase.from as jest.Mock;
function query(result: any) {
  const chain: any = {};
  for (const method of ['select','eq','not','is','update','order','limit']) chain[method] = jest.fn(() => chain);
  chain.single = jest.fn(async () => result);
  chain.then = (resolve: any) => resolve(result);
  from.mockReturnValue(chain);
  return chain;
}
beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Logger, 'error').mockImplementation(() => undefined);
});
it('counts false and nullable legacy read values with the canonical boolean', async () => {
  const chain = query({ count: 2, error: null });
  await expect(notificationsService.getUnreadCount('owner')).resolves.toBe(2);
  expect(chain.eq).toHaveBeenCalledWith('user_id', 'owner');
  expect(chain.not).toHaveBeenCalledWith('read', 'is', true);
});
it('marks one notification using the canonical boolean and returned row', async () => {
  const chain = query({ data: { id: 'notice', read: true }, error: null });
  await notificationsService.markAsRead('notice');
  expect(chain.update).toHaveBeenCalledWith({ read: true });
  expect(chain.eq).toHaveBeenCalledWith('id', 'notice');
  expect(chain.select).toHaveBeenCalledWith('id,read');
  expect(chain.single).toHaveBeenCalled();
});
it('does not claim a mark succeeded without a returned row', async () => {
  query({ data: null, error: null });
  await expect(notificationsService.markAsRead('not-owned')).rejects.toThrow();
});
it('marks only the owner’s unread notifications including null', async () => {
  const chain = query({ data: [{ id: 'notice', read: true }], error: null });
  await notificationsService.markAllAsRead('owner');
  expect(chain.update).toHaveBeenCalledWith({ read: true });
  expect(chain.eq).toHaveBeenCalledWith('user_id', 'owner');
  expect(chain.not).toHaveBeenCalledWith('read', 'is', true);
});

it('refuses mark-all false success with no returned data', async () => {
  query({ data: null, error: null });
  await expect(notificationsService.markAllAsRead('owner')).rejects.toThrow();
});
it('deletes only a named owner row and confirms returned id', async () => {
  const chain = query({ data: { id: 'notice' }, error: null });
  chain.delete = jest.fn(() => chain);
  await notificationsService.deleteNotification('notice','owner');
  expect(chain.delete).toHaveBeenCalled();
  expect(chain.eq).toHaveBeenCalledWith('id','notice');
  expect(chain.eq).toHaveBeenCalledWith('user_id','owner');
  expect(chain.select).toHaveBeenCalledWith('id');
  expect(chain.single).toHaveBeenCalled();
});
it('refuses delete success when no row returned', async () => {
  const chain = query({ data: null, error: null });
  chain.delete = jest.fn(() => chain);
  await expect(notificationsService.deleteNotification('not-owned','owner')).rejects.toThrow();
});
