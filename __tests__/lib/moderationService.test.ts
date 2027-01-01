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
const clipReport = { id: 'report-id', context: 'skatetv_clip', context_id: 'clip-id' };
it('finds reviewed clip reports without a pending-status filter', async () => {
  await expect(moderationService.getClipReports('owner','old-report')).resolves.toEqual([]);
  expect(chain.eq.mock.calls).toEqual([['context','skatetv_clip'],['id','old-report']]);
  expect(chain.limit).toHaveBeenCalledWith(50);
});
it('requires trusted admin and specific clip context before calling moderation RPCs', async () => {
  await expect(moderationService.getClipModeration('owner',{ ...clipReport, context: 'profile' })).rejects.toThrow();
  mockGetUser.mockResolvedValueOnce({ data:{ user:{ id:'owner', app_metadata:{ role:'user' }, user_metadata:{ role:'admin' } } }, error:null });
  await expect(moderationService.setClipHidden('owner',clipReport,true)).rejects.toThrow();
  expect(mockRpc).not.toHaveBeenCalled();
});
it('requires exact clip and intended state readback, including missing backend', async () => {
  mockRpc.mockResolvedValueOnce({ data:{ clip_id:'clip-id',hidden:false },error:null });
  await expect(moderationService.getClipModeration('owner',clipReport)).resolves.toEqual({clip_id:'clip-id',hidden:false});
  expect(mockRpc).toHaveBeenCalledWith('get_skatetv_clip_moderation',{ p_report_id:'report-id' });
  mockRpc.mockResolvedValueOnce({ data:{ clip_id:'clip-id',hidden:true },error:null });
  await expect(moderationService.setClipHidden('owner',clipReport,true)).resolves.toEqual({clip_id:'clip-id',hidden:true});
  expect(mockRpc).toHaveBeenCalledWith('set_skatetv_clip_hidden',{ p_report_id:'report-id',p_hidden:true });
  mockRpc.mockResolvedValueOnce({ data:{ clip_id:'other',hidden:true },error:null });
  await expect(moderationService.setClipHidden('owner',clipReport,true)).rejects.toThrow();
  mockRpc.mockResolvedValueOnce({ data:{ clip_id:'clip-id',hidden:true },error:null });
  await expect(moderationService.setClipHidden('owner',clipReport,false)).rejects.toThrow();
  mockRpc.mockResolvedValueOnce({ data:null,error:{ code:'PGRST202' } });
  await expect(moderationService.getClipModeration('owner',clipReport)).rejects.toEqual({code:'PGRST202'});
});


it('confirms only the report for the exact owner and clip, refusing old RPC owner-only dedupe', async () => {
  const clip = {id:'clip-id',user_id:'other'};
  const exact = {id:'report-id',reporter_id:'owner',reported_user_id:'other',context:'skatetv_clip',context_id:'clip-id'};
  mockRpc.mockResolvedValue({data:'report-id',error:null});
  chain.single.mockResolvedValueOnce({data:exact,error:null});
  await expect(moderationService.reportSkateTVClip('owner',clip,'spam','  details  ')).resolves.toBe('report-id');
  expect(mockRpc).toHaveBeenCalledWith('report_user',{p_reporter_id:'owner',p_reported_user_id:'other',p_report_type:'spam',p_reason:'details',p_context:'skatetv_clip',p_context_id:'clip-id'});
  expect(chain.eq.mock.calls).toEqual([['id','report-id'],['reporter_id','owner']]);
  chain.single.mockResolvedValueOnce({data:{...exact,context_id:'other-clip'},error:null});
  await expect(moderationService.reportSkateTVClip('owner',clip,'spam','details')).rejects.toThrow('specific clip report');
  await expect(moderationService.reportSkateTVClip('different',clip,'spam','details')).rejects.toThrow('Sign in again');
  await expect(moderationService.reportSkateTVClip('owner',{...clip,user_id:'owner'},'spam','details')).rejects.toThrow();
  expect(mockRpc).toHaveBeenCalledTimes(2);
});
