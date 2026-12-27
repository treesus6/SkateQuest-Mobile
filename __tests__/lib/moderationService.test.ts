import { moderationService } from '../../lib/moderationService';

const mockGetUser = jest.fn();
const mockFrom = jest.fn();
const mockRpc = jest.fn();
jest.mock('../../lib/supabase', () => ({
  supabase: {
    auth: { getUser: (...args: unknown[]) => mockGetUser(...args) },
    from: (...args: unknown[]) => mockFrom(...args),
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));
jest.mock('../../lib/logger', () => ({ Logger: { error: jest.fn() } }));
const fixture = { id: 'report-id', status: 'reviewed', moderator_id: 'owner', reviewed_at: '2026-12-28T00:00:00Z' };
let chain: any;
beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: { id: 'owner', app_metadata: { role: 'admin' } } }, error: null });
  chain = { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), order: jest.fn().mockReturnThis(),
    limit: jest.fn().mockResolvedValue({ data: [], error: null }), update: jest.fn().mockReturnThis(),
    single: jest.fn().mockResolvedValue({ data: fixture, error: null }) };
  mockFrom.mockReturnValue(chain);
});
it('sends optional report RPC fields explicitly as null', async () => {
  mockRpc.mockResolvedValue({ data: 'report-id', error: null });
  await expect(moderationService.reportUser('owner','other','spam','fixture')).resolves.toBe('report-id');
  expect(mockRpc).toHaveBeenCalledWith('report_user',{ p_reporter_id:'owner', p_reported_user_id:'other', p_report_type:'spam', p_reason:'fixture', p_context:null, p_context_id:null });
});
it('does not query a queue for a forged user_metadata role or a mismatched user', async () => {
  mockGetUser.mockResolvedValueOnce({ data:{ user:{ id:'owner', app_metadata:{ role:'user' }, user_metadata:{ role:'admin' } } }, error:null });
  await expect(moderationService.getPendingReports('owner')).rejects.toThrow();
  await expect(moderationService.getPendingReports('another-id')).rejects.toThrow();
  expect(mockFrom).not.toHaveBeenCalled();
});
it('loads real pending user reports and orders oldest first', async () => {
  await expect(moderationService.getPendingReports('owner',20)).resolves.toEqual([]);
  expect(mockFrom).toHaveBeenCalledWith('user_reports');
  expect(chain.eq).toHaveBeenCalledWith('status','pending');
  expect(chain.order).toHaveBeenCalledWith('created_at',{ ascending:true });
  expect(chain.limit).toHaveBeenCalledWith(20);
});
it('review updates only a pending report and requires matching readback', async () => {
  await expect(moderationService.reviewReport('report-id','owner','reviewed')).resolves.toEqual(fixture);
  expect(chain.update).toHaveBeenCalledWith({ status:'reviewed', moderator_id:'owner', reviewed_at:expect.any(String) });
  expect(chain.eq.mock.calls).toEqual([['id','report-id'],['status','pending']]);
  chain.single.mockResolvedValueOnce({ data: null, error: null });
  await expect(moderationService.reviewReport('report-id','owner','dismissed')).rejects.toThrow();
});
