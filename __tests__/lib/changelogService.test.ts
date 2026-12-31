import { changelogService } from '../../lib/changelogService';
import { supabase } from '../../lib/supabase';
const from = supabase.from as jest.Mock;
const canonicalFields = 'id,version,title,body,published_at';
const fields = `${canonicalFields},description,release_notes,features,bug_fixes,known_issues,release_date,is_critical,platform,created_at`;
const item={id:'a',version:'1.2.3',title:'Fixture',body:'Release body',published_at:'2026-12-26T00:00:00Z'};
function query(result: {data:any,error:any}){
 const q:any={};
 for(const m of ['select','order','limit','eq','gt','overrideTypes']) q[m]=jest.fn(()=>q);
 q.single=jest.fn(()=>q);
 q.then=(resolve:any,reject:any)=>Promise.resolve(result).then(resolve,reject);
 return q;
}
beforeEach(()=>jest.clearAllMocks());
it('reads canonical fields, orders by published_at, and returns only successful results',async()=>{
 const q=query({data:[item],error:null});from.mockReturnValueOnce(q);
 await expect(changelogService.getMostRecentChangelogs(20)).resolves.toEqual([item]);
 expect(from).toHaveBeenCalledWith('changelogs');expect(q.select).toHaveBeenCalledWith(fields);
 expect(q.order).toHaveBeenCalledWith('published_at',{ascending:false,nullsFirst:false});expect(q.limit).toHaveBeenCalledWith(20);
 const empty=query({data:[],error:null});from.mockReturnValueOnce(empty);
 await expect(changelogService.getMostRecentChangelogs()).resolves.toEqual([]);
 const fail=query({data:null,error:{code:'42501'}});from.mockReturnValueOnce(fail);
 await expect(changelogService.getMostRecentChangelogs()).rejects.toMatchObject({code:'GET_CHANGELOGS_FAILED'});
});
it('keeps latest and exact-version reads on the real columns',async()=>{
 const latest=query({data:item,error:null});from.mockReturnValueOnce(latest);
 await expect(changelogService.getLatestChangelog()).resolves.toEqual(item);
 expect(latest.select).toHaveBeenCalledWith(fields);expect(latest.order).toHaveBeenCalledWith('published_at',{ascending:false,nullsFirst:false});
 const exact=query({data:item,error:null});from.mockReturnValueOnce(exact);
 await expect(changelogService.getChangelogByVersion('1.2.3')).resolves.toEqual(item);
 expect(exact.eq).toHaveBeenCalledWith('version','1.2.3');
});
it('uses published_at for releases after the selected version',async()=>{
 const first=query({data:{published_at:item.published_at},error:null});
 const second=query({data:[item],error:null});from.mockReturnValueOnce(first).mockReturnValueOnce(second);
 await expect(changelogService.getChangelogsSinceVersion('1.2.2')).resolves.toEqual([item]);
 expect(first.select).toHaveBeenCalledWith('published_at');expect(second.gt).toHaveBeenCalledWith('published_at',item.published_at);
});

it('does not use a null publication date as a since-version cutoff',async()=>{
 const first=query({data:{published_at:null},error:null});from.mockReturnValueOnce(first);
 await expect(changelogService.getChangelogsSinceVersion('1.2.2')).rejects.toMatchObject({code:'GET_SINCE_VERSION_FAILED'});
 expect(first.gt).not.toHaveBeenCalled();expect(from).toHaveBeenCalledTimes(1);
});

it('falls back to canonical fields only for an undefined optional column', async()=>{
 const missing=query({data:null,error:{code:'42703'}});const canonical=query({data:[item],error:null});
 from.mockReturnValueOnce(missing).mockReturnValueOnce(canonical);
 await expect(changelogService.getMostRecentChangelogs(20)).resolves.toEqual([item]);
 expect(missing.select).toHaveBeenCalledWith(fields);expect(canonical.select).toHaveBeenCalledWith(canonicalFields);
 expect(canonical.limit).toHaveBeenCalledWith(20);
});
it('preserves structured releases and does not retry permission failures',async()=>{
 const rich={...item,description:'Description',release_notes:'Notes',features:['New feature'],bug_fixes:['Repair'],known_issues:['Known issue'],is_critical:true};
 const success=query({data:[rich],error:null});from.mockReturnValueOnce(success);
 await expect(changelogService.getMostRecentChangelogs()).resolves.toEqual([rich]);
 from.mockClear();from.mockReturnValueOnce(query({data:null,error:{code:'42501'}}));
 await expect(changelogService.getMostRecentChangelogs()).rejects.toMatchObject({code:'GET_CHANGELOGS_FAILED'});
 expect(from).toHaveBeenCalledTimes(1);
});
it('retains the existing critical and admin operations',()=>{
 expect(typeof changelogService.getCriticalUpdates).toBe('function');
 expect(typeof changelogService.createChangelog).toBe('function');
 expect(typeof changelogService.updateChangelog).toBe('function');
});
