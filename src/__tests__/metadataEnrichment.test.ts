import { TmdbEnricher, type EnrichmentResult } from '../aggregation/enrichment';
import { fixtureRaw } from '../aggregation/referenceFixtures';
import { processBatch } from '../aggregation/pipeline';
import { aggregationRules } from '../aggregation/rules';

const content=()=>processBatch([fixtureRaw({legacyKind:'movie',name:'Dune (2021)'})],aggregationRules).contents[0]!;
const details={id:42,title:'Dune',original_title:'Dune',release_date:'2021-10-01',genres:[{id:878,name:'Science Fiction'}],credits:{cast:[],crew:[]}};
function setup(overrides:Partial<ConstructorParameters<typeof TmdbEnricher>[0]>={}){
  const cache=new Map<string,EnrichmentResult>();
  const transport=jest.fn<typeof fetch,Parameters<typeof fetch>>() as unknown as jest.MockedFunction<typeof fetch>;
  transport.mockImplementation(async url=>new Response(JSON.stringify(String(url).includes('/search/')?{results:[details]}:details)));
  const client=new TmdbEnricher({authorized:true,attributionConfigured:true,token:'not-a-real-key',cache:{read:async key=>cache.get(key)??null,write:async(key,value)=>{cache.set(key,value);}},transport,...overrides});
  return{client,transport,cache};
}
describe('Optional metadata integration with mocked HTTP only',()=>{
  it('is disabled without owner-approved authorization and attribution',async()=>{
    const {client,transport}=setup({authorized:false});expect((await client.enrich(content(),'fr-FR')).status).toBe('disabled');expect(transport).not.toHaveBeenCalled();
  });
  it('mutualizes duplicate lookups and persists positive results',async()=>{
    const {client,transport}=setup();
    const results=await Promise.all(Array.from({length:12},()=>client.enrich(content(),'en-US')));
    expect(results.every(r=>r.status==='verified')).toBe(true);expect(transport).toHaveBeenCalledTimes(2);
    await client.enrich(content(),'en-US');expect(transport).toHaveBeenCalledTimes(2);
    expect(transport.mock.calls.every(([url])=>!String(url).includes('private')&&!String(url).includes('username'))).toBe(true);
  });
  it('validates supplied TMDB hints against resource title, type and year',async()=>{
    const {client,transport}=setup();transport.mockResolvedValue(new Response(JSON.stringify({...details,release_date:'1984-01-01'})));
    const result=await client.enrich({...content(),tmdbHint:'42'},'en-US');expect(result.status).toBe('unresolved');expect(result.reasons).toContain('conflicting-release-year');expect(transport).toHaveBeenCalledTimes(1);
  });
  it('does not choose arbitrarily between search homonyms and caches the negative result',async()=>{
    const {client,transport}=setup();transport.mockImplementation(async()=>new Response(JSON.stringify({results:[details,{...details,id:43}]})));
    expect((await client.enrich(content(),'en-US')).status).toBe('unresolved');await client.enrich(content(),'en-US');expect(transport).toHaveBeenCalledTimes(1);
  });
  it('never sends unsafe titles, URLs or source credentials',async()=>{
    const {client,transport}=setup();await client.enrich({...content(),title:'https://private.example/username/password'},'en-US');expect(transport).not.toHaveBeenCalled();
  });
  it('preserves a usable local catalog when the API is unavailable or the cache is broken',async()=>{
    const {client,transport}=setup({cache:{read:async()=>{throw new Error('disk');},write:async()=>{throw new Error('disk');}}});
    transport.mockRejectedValue(new Error('offline'));expect((await client.enrich(content(),'en-US')).status).toBe('temporary-error');
    expect(content().title).toBe('Dune');
  });
  it('obeys the request budget even when search succeeds but details are unavailable',async()=>{
    const {client,transport}=setup({maxRequests:1});expect((await client.enrich(content(),'en-US')).status).toBe('temporary-error');expect(transport).toHaveBeenCalledTimes(1);
  });
  it('backs off after temporary server failures, with a bounded retry count',async()=>{
    jest.useFakeTimers();try{
      const {client,transport}=setup();transport.mockImplementation(async()=>new Response('',{status:503}));
      const result=client.enrich(content(),'en-US');await jest.runAllTimersAsync();expect((await result).status).toBe('temporary-error');expect(transport).toHaveBeenCalledTimes(3);
    }finally{jest.useRealTimers();}
  });
  it('limits concurrent HTTP requests to two',async()=>{
    let active=0,max=0;
    const {client}=setup({transport:async()=>{active++;max=Math.max(max,active);await new Promise(resolve=>setTimeout(resolve,1));active--;return new Response(JSON.stringify(details));}});
    await Promise.all(Array.from({length:8},(_,i)=>client.enrich({...content(),key:String(i),tmdbHint:String(i+1)},'en-US')));expect(max).toBe(2);
  });
});
