import { processBatch } from '../aggregation/pipeline';
import { aggregationRules } from '../aggregation/rules';
import { decideMatch } from '../aggregation/matching';
import { fixtureRaw, referenceFixtures } from '../aggregation/referenceFixtures';
import type { CanonicalContent, RawContent } from '../aggregation/models';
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
  test('similarity, titles and years alone never auto-merge',()=>{
    const result=decideMatch(normalized('Dune',2021),candidate('Dune',2021),aggregationRules);expect(result.level).toBe('MEDIUM');expect(result.apply).toBe(false);
  });
  test('a provider reference groups copies when the cleaned title or the year agrees',()=>{
    const ref=(name:string,tmdb:string,kind:'movie'|'series'='movie')=>processBatch([fixtureRaw({legacyKind:kind,name,payload:{tmdb}})],aggregationRules).contents[0]!;
    const into=(value:ReturnType<typeof ref>)=>({...value,id:'candidate',parentId:null,status:'unresolved' as const});
    // Same title across dubs and qualities.
    expect(decideMatch(ref('EN - Heat (1995)','949'),into(ref('4K-NF - Heat','949')),aggregationRules).apply).toBe(true);
    // Translated title, same year.
    expect(decideMatch(ref('DE - Sie nennen ihn Radio (2003)','13920'),into(ref('NF - Radio (2003)','13920')),aggregationRules).reasons).toEqual(['same-provider-reference','same-year']);
    // Wrong provider reference on another title without a year: proposal at most.
    expect(decideMatch(ref('TOP - The Meg','615656'),into(ref('EN - Meg 2: The Trench (2023)','615656')),aggregationRules).apply).toBe(false);
    // Remakes and kinds stay apart even with one reference.
    expect(decideMatch(ref('Dune (1984)','438631'),into(ref('Dune (2021)','438631')),aggregationRules).apply).toBe(false);
    expect(decideMatch(ref('Dark (2017)','70523','series'),into(ref('Dark (2017)','70523')),aggregationRules).apply).toBe(false);
    expect(decideMatch(ref('Dark (2017)','1'),into(ref('Dark (2017)','2')),aggregationRules).apply).toBe(false);
  });
  test('name prefixes become language, platform, quality and labels, not title words',()=>{
    const movie=(name:string,category='')=>processBatch([fixtureRaw({legacyKind:'movie',name,category})],aggregationRules).contents[0]!;
    expect(movie('4K-DE-DV - Example Title (2024)')).toMatchObject({title:'Example Title',year:2024,language:'de',quality:'4k',metadata:{dynamicRange:{value:'dv'}}});
    // A year still to come is part of the title, so it neither dates the film nor merges it with the first one.
    expect(movie('NF - Death Race 2050')).toMatchObject({title:'Death Race 2050',year:null});
    expect(movie('ES - Death Race 2050 (2017)')).toMatchObject({title:'Death Race 2050',year:2017});
    expect(movie('EN - Juarez 2045')).toMatchObject({title:'Juarez 2045',year:null});
    // The separator before a removed year goes with it; a dash glued to a word stays.
    expect(movie('ES - Avatar 5 - 2027')).toMatchObject({title:'Avatar 5',year:2027});
    expect(movie('NF - Some Show | 2021')).toMatchObject({title:'Some Show',year:2021});
    expect(movie('NF - GAMERA -Rebirth-')).toMatchObject({title:'GAMERA -Rebirth-'});
    expect(movie('NF - Example Drama (KR)')).toMatchObject({title:'Example Drama',country:'KR',metadata:{platform:{value:'netflix'}}});
    expect(movie('EN-TOP - 111. Example (1995)')).toMatchObject({title:'Example',language:'en',metadata:{labels:{value:['TOP']}}});
    // A ranked release name, its dash glued to the rank: the same film as `EN - Batman Begins (2005)`.
    expect(movie('EN-TOP -129.Batman.Begins.2005')).toMatchObject({title:'Batman Begins',key:'batman begins',year:2005,language:'en'});
    expect(movie('EN-TOP - 86.3.Idiots.2009')).toMatchObject({title:'3 Idiots',year:2009});
    // Without a dot after it, or before a spaced title, the number belongs to the title.
    expect(movie('TOP - 21 Bridges').title).toBe('21 Bridges');
    expect(movie('TOP - 12.12: The Day (Seoul-ui bom) (2023)').title).toBe('12.12: The Day (Seoul-ui bom)');
    expect(movie('RU -13 Example')).toMatchObject({title:'13 Example',language:'ru'});
    // Words joined by dots are spaced; initials, sites, files and two words written so on purpose stay.
    expect(movie('IN - Kahu.Chhu.Sambhalo.Chho').title).toBe('Kahu Chhu Sambhalo Chho');
    expect(movie('Ek.Selfie.Sajode.&.Double.Swari').title).toBe('Ek Selfie Sajode & Double Swari');
    expect(movie('IN - Amar.Singh Chamkila (2024)').title).toBe('Amar Singh Chamkila');
    for(const name of ['S.O.S. Titanic','L.A. Confidential','C.R.A.Z.Y.','G.I.Joe','Alibi.com 2','PK.COM.CN','Bruh.mp4','Dev.D'])expect(movie(name).title).toBe(name);
    for(const [name,title] of [['IN - Ra.One  (2011)','Ra.One'],['EN - After.Life (2009)','After.Life']] as const)expect(movie(name).title).toBe(title);
    expect(movie('IN - Example','IN - HINDI')).toMatchObject({title:'Example',country:'IN',language:'hi'});
    // The item prefix wins over the folder language.
    expect(movie('FR - Example','DE - FILME')).toMatchObject({language:'fr'});
    expect(movie('Example','NETFLIX MOVIES').metadata.platform?.value).toBe('netflix');
    // Title words that merely look like tags stay.
    for(const name of ['CSI: Miami','FBI: Most Wanted','WALL-E: Example','ABBA - The Movie'])expect(movie(name).title).toBe(name);
    const live=(name:string)=>processBatch([fixtureRaw({name})],aggregationRules).contents[0]!;
    expect(live('M6 - Boutique').title).toBe('M6 - Boutique');
    expect(live('AT&T: Example News')).toMatchObject({title:'Example News'});
    expect(live('24/7: Example Show').metadata.labels?.value).toEqual(['24/7']);
    expect(live('SE: Example ᴿᴬᵂ ⁵⁰ᶠᵖˢ').title).toBe('Example');
    expect(live('##### SPORTS #####').metadata.separator?.value).toBe(true);
    expect(live('NO EVENT STREAMING NOW | US: EXAMPLE PPV 7').metadata.placeholder?.value).toBe(true);
    // Unknown two-letter tags are labels, not invented countries.
    expect(live('RK: Example')).toMatchObject({title:'Example',country:null});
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
  test('genres in many languages, film folders and platform collections',()=>{
    const vod=(input:Partial<RawContent>)=>processBatch([fixtureRaw({legacyKind:'movie',...input})],aggregationRules).contents[0]!.genres;
    expect(vod({legacyKind:'series',name:'Show',genre:'Komödie, Krimi'})).toEqual(['comedy','crime']);
    expect(vod({legacyKind:'series',name:'Show',genre:'Akcja i Przygoda'})).toEqual(['action','adventure']);
    expect(vod({name:'Film',category:'PT/BR - TERROR'})).toEqual(['horror']);
    expect(vod({name:'Film',category:'DE - KINDER FILME'})).toEqual(['kids']);
    expect(vod({name:'Match',category:'SOCCER FOOTBALL'})).toEqual(['sports']);
    // A brand folder is a collection, not a genre: `DISNEY+` is not only for children.
    expect(vod({name:'D+ - Film',category:'DISNEY+ MOVIES'})).toEqual(['other','platform:disney']);
    expect(vod({name:'NF - Film',genre:'Drama'})).toEqual(['drama','platform:netflix']);
  });
  test('live channels: generic words, then names, then folders, then brands',()=>{
    const live=(name:string,category='')=>processBatch([fixtureRaw({name,category})],aggregationRules).contents[0]!.genres;
    expect(live('AT&T: ESPN 2','US| AT&T')).toEqual(['sports']);
    expect(live('US: FOX SPORTS 1','US| FOX')).toEqual(['sports']);
    expect(live('US: FOX 5 NEW YORK','US| LOCALS')).toEqual(['general']);
    expect(live('France 3 Bretagne','Local')).toEqual(['local']);
    expect(live('Unknown 1','US| ESPN+ PPV')).toEqual(['sports']);
    expect(live('Unknown 2','AL| ALBANIA')).toEqual(['other']);
  });
  test('adult flag or explicit folder is retained without interpreting arbitrary title substrings',()=>{
    expect(processBatch([fixtureRaw({category:'XXX'})],aggregationRules).contents[0]?.adult).toBe(true);
    expect(processBatch([fixtureRaw({name:'Adult Education',category:'Education'})],aggregationRules).contents[0]?.adult).toBe(false);
  });
});
