import { processBatch } from '../aggregation/pipeline';
import { aggregationRules } from '../aggregation/rules';
import { decideMatch } from '../aggregation/matching';
import { fixtureRaw, referenceFixtures } from '../aggregation/referenceFixtures';
import type { CanonicalContent } from '../aggregation/models';
import { matchingReference } from '../aggregation/matchingReference';

describe('Hand-labeled synthetic aggregation reference',()=>{
  test.each(matchingReference)('identity decision: $name',item=>{expect(decideMatch(item.a,{...item.b,id:'reference',parentId:'parent',status:'unresolved'} as CanonicalContent,aggregationRules,item.proof).apply).toBe(item.merge);});
  test.each(referenceFixtures)('$name',({input,expected})=>{
    const value=processBatch([fixtureRaw(input)],aggregationRules).contents[0]!;
    const {genre,genres,...fields}=expected;
    expect(value).toMatchObject(fields);expect([...value.genres].sort()).toEqual([...(genres??[genre])].sort());
  });
  const normalized=(name:string,year:number|null=null)=>processBatch([fixtureRaw({legacyKind:'movie',name,year})],aggregationRules).contents[0]!;
  const candidate=(name:string,year:number|null=null)=>({...normalized(name,year),id:'candidate',parentId:null,status:'unresolved' as const});
  test('similarity, provider TMDB hints, titles and years alone never auto-merge',()=>{
    const a={...normalized('Dune',2021),tmdbHint:'438631'};
    const b={...candidate('Dune',2021),tmdbHint:'438631'};
    const result=decideMatch(a,b,aggregationRules);expect(result.level).toBe('MEDIUM');expect(result.apply).toBe(false);
  });
  test('remake and type conflicts override even a user confirmation or external proof',()=>{
    expect(decideMatch(normalized('Dune',1984),candidate('Dune',2021),aggregationRules,{sameVerifiedExternalId:true}).apply).toBe(false);
    expect(decideMatch({...normalized('Dark'),kind:'series'},candidate('Dark'),aggregationRules,{userValidated:true}).apply).toBe(false);
  });
  test('regional, language and timeshift editions never merge by title',()=>{
    const live=(name:string,country:string,language:string)=>processBatch([fixtureRaw({name,country,language})],aggregationRules).contents[0]!;
    const b={...live('BBC One','GB','en'),id:'b',parentId:null,status:'identified'} as CanonicalContent;
    for(const a of [live('BBC One +1','GB','en'),live('BBC One Scotland','GB','en'),live('BBC One','US','en'),live('BBC One','GB','ar')])expect(decideMatch(a,b,aggregationRules,{userValidated:true}).apply).toBe(false);
  });
  test('unknown episode numbers remain independent, known coordinates can merge',()=>{
    const ep=processBatch([fixtureRaw({legacyKind:'episode',name:'Show'})],aggregationRules).contents[0]!;
    const b={...ep,id:'b',parentId:'series',status:'unresolved'} as CanonicalContent;
    expect(decideMatch(ep,b,aggregationRules,{sameEpisodeCoordinates:true}).apply).toBe(false);
    expect(decideMatch({...ep,season:1,episode:1},{...b,season:1,episode:1},aggregationRules,{sameEpisodeCoordinates:true}).apply).toBe(true);
  });
  test('provider external_id is never a TMDB ID; raw provider data remains unchanged',()=>{
    const raw=fixtureRaw({legacyKind:'movie',name:'Dune (2021)',providerId:'999',payload:{external_id:'999',tmdb_id:'438631'}});
    const before=JSON.stringify(raw);expect(processBatch([raw],aggregationRules).contents[0]?.tmdbHint).toBe('438631');expect(JSON.stringify(raw)).toBe(before);
    expect(processBatch([{...raw,payload:{external_id:'999'}}],aggregationRules).contents[0]?.tmdbHint).toBeNull();
  });
  test('genres are multiple; country and quality are independent axes',()=>{
    const value=processBatch([fixtureRaw({legacyKind:'movie',name:'FR | Film (2023) 4K',genre:'Action / Thriller'})],aggregationRules).contents[0]!;
    expect(value.genres).toEqual(expect.arrayContaining(['action','thriller']));expect(value.genres).not.toContain('FR');expect(value.country).toBe('FR');
  });
  test('adult flag or explicit folder is retained without interpreting arbitrary title substrings',()=>{
    expect(processBatch([fixtureRaw({category:'XXX'})],aggregationRules).contents[0]?.adult).toBe(true);
    expect(processBatch([fixtureRaw({name:'Adult Education',category:'Education'})],aggregationRules).contents[0]?.adult).toBe(false);
  });
});
