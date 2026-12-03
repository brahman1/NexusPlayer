import { fixtureRaw } from './referenceFixtures';
import { processBatch } from './pipeline';
import { aggregationRules } from './rules';
import { decideMatch } from './matching';
import type { RawContent,CanonicalContent } from './models';
const value=(input:Partial<RawContent>)=>processBatch([fixtureRaw(input)],aggregationRules).contents[0]!;
const movie=(year:number|null)=>value({legacyKind:'movie',name:'Dune',year});
const live=(name:string,country='GB',language='en')=>value({name,country,language});
const episode=(name:string)=>value({legacyKind:'episode',name});
export const matchingReference=[
  {name:'unverified exact movie',a:movie(2021),b:movie(2021),proof:{},merge:false},
  {name:'remake barrier',a:movie(1984),b:movie(2021),proof:{sameVerifiedExternalId:true},merge:false},
  {name:'different types',a:movie(2021),b:value({legacyKind:'series',name:'Dune',year:2021}),proof:{userValidated:true},merge:false},
  {name:'verified same work',a:movie(2021),b:movie(2021),proof:{sameVerifiedExternalId:true},merge:true},
  {name:'explicit user match',a:movie(2021),b:movie(2021),proof:{userValidated:true},merge:true},
  {name:'unknown years not proof',a:movie(null),b:movie(null),proof:{},merge:false},
  {name:'provider reference and same title',a:value({legacyKind:'movie',name:'FR - Dune (2021)',payload:{tmdb:'438631'}}),b:value({legacyKind:'movie',name:'4K-EN - Dune',payload:{tmdb:'438631'}}),proof:{},merge:true},
  {name:'provider reference on another title without year',a:value({legacyKind:'movie',name:'Dune',payload:{tmdb:'438631'}}),b:value({legacyKind:'movie',name:'Dune: Part Two (2024)',payload:{tmdb:'438631'}}),proof:{},merge:false},
  {name:'timeshift barrier',a:live('BBC One +1'),b:live('BBC One'),proof:{sameDirectoryEdition:true},merge:false},
  {name:'regional barrier',a:live('BBC One Scotland'),b:live('BBC One'),proof:{userValidated:true},merge:false},
  {name:'language barrier',a:live('beIN Sports 1','FR','fr'),b:live('beIN Sports 1','FR','ar'),proof:{sameDirectoryEdition:true},merge:false},
  {name:'country barrier',a:live('BBC One','US'),b:live('BBC One','GB'),proof:{sameDirectoryEdition:true},merge:false},
  {name:'reviewed same edition quality variants',a:live('BBC One HD'),b:live('BBC One 4K'),proof:{sameDirectoryEdition:true},merge:true},
  {name:'unknown episodes not proof',a:episode('Unnumbered'),b:episode('Unnumbered'),proof:{sameEpisodeCoordinates:true},merge:false},
  {name:'known parent and episode',a:episode('Show S01E01'),b:episode('Show S01E01'),proof:{sameEpisodeCoordinates:true},merge:true},
  {name:'double episode barrier',a:episode('Show S01E01-E02'),b:episode('Show S01E01'),proof:{sameEpisodeCoordinates:true},merge:false},
  {name:'different season barrier',a:episode('Show S02E01'),b:episode('Show S01E01'),proof:{sameEpisodeCoordinates:true},merge:false},
  {name:'missing episode is not invented',a:episode('Show S01E03'),b:episode('Show S01E01'),proof:{sameEpisodeCoordinates:true},merge:false},
];
export function matchingReferenceMetrics(){
  let accepted=0,correct=0,falseGroupings=0;
  for(const item of matchingReference){const result=decideMatch(item.a,{...item.b,id:'reference',parentId:'parent',status:'unresolved'} as CanonicalContent,aggregationRules,item.proof);if(result.apply){accepted++;if(item.merge)correct++;else falseGroupings++;}}
  return{samples:matchingReference.length,accepted,correct,falseGroupings,precision:accepted?correct/accepted:null,falseGroupingRate:falseGroupings/matchingReference.filter(item=>!item.merge).length};
}
