import { readSkateTVBlocks, setSkateTVBlock } from '../../lib/skateTVBlocks';

const mockAuth = jest.fn();
const mockFrom = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: { auth: { getUser: (...a: unknown[]) => mockAuth(...a) }, from: (...a: unknown[]) => mockFrom(...a) } }));
let query: any;
const row = { blocked_user_id:'peer', profiles:{ username:'peer' } };
beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.mockResolvedValue({data:{user:{id:'owner'}},error:null});
  query = {select:jest.fn().mockReturnThis(),eq:jest.fn().mockReturnThis(),not:jest.fn().mockResolvedValue({data:[row],error:null}),insert:jest.fn().mockResolvedValue({error:null}),delete:jest.fn()};
  query.delete.mockReturnValue({eq:jest.fn().mockReturnValue({eq:jest.fn().mockResolvedValue({error:null})})});
  mockFrom.mockReturnValue(query);
});
it('reads only the signed-in actor outgoing blocks using the precise target FK',async()=>{
  await expect(readSkateTVBlocks('owner')).resolves.toEqual([row]);
  expect(query.select).toHaveBeenCalledWith('blocked_user_id,profiles!blocked_users_blocked_user_id_fkey(username)');
  expect(query.eq).toHaveBeenCalledWith('user_id','owner');
  await expect(readSkateTVBlocks('someone-else')).rejects.toThrow('Sign in again');
});
it('confirms real block and idempotent conflict; never reports a missing block as success',async()=>{
  await expect(setSkateTVBlock('owner','peer',true)).resolves.toEqual([row]);
  expect(query.insert).toHaveBeenCalledWith({user_id:'owner',blocked_user_id:'peer'});
  query.insert.mockResolvedValue({error:{code:'23505'}});
  await expect(setSkateTVBlock('owner','peer',true)).resolves.toEqual([row]);
  query.not.mockResolvedValue({data:[],error:null});
  await expect(setSkateTVBlock('owner','peer',true)).rejects.toThrow('not confirmed');
  await expect(setSkateTVBlock('owner','owner',true)).rejects.toThrow('another skater');
});
it('requires readback absence on unblock, including retry after already absent',async()=>{
  await expect(setSkateTVBlock('owner','peer',false)).rejects.toThrow('not confirmed');
  query.not.mockResolvedValue({data:[],error:null});
  await expect(setSkateTVBlock('owner','peer',false)).resolves.toEqual([]);
  expect(query.delete).toHaveBeenCalledTimes(2);
});
