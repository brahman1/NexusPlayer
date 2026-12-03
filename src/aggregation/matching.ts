import type { AggregationConfig, CanonicalContent, MatchDecision, NormalizedContent } from './models';

export function decideMatch(incoming: NormalizedContent, candidate: CanonicalContent,
  config: Pick<AggregationConfig, 'high' | 'medium'>, proof: { sameVerifiedExternalId?: boolean; userValidated?: boolean; samePersistentSource?: boolean; sameEpisodeCoordinates?: boolean; sameDirectoryEdition?:boolean } = {}): MatchDecision {
  const reasons: string[] = [];
  const reject = (reason: string): MatchDecision => ({ score: 0, level: 'LOW', apply: false, reasons: [reason], candidateId: candidate.id });
  if (incoming.kind !== candidate.kind) return reject('different-content-types');
  if (incoming.year !== null && candidate.year !== null && incoming.year !== candidate.year) return reject('conflicting-release-years');
  if (incoming.kind === 'episode' && (incoming.season !== candidate.season || incoming.episode !== candidate.episode || incoming.episodeEnd !== candidate.episodeEnd)) return reject('conflicting-episode-numbering');
  if(incoming.kind==='live'){
    const editionConflict=incoming.edition!==candidate.edition&&!(proof.samePersistentSource&&incoming.key===candidate.key&&(incoming.metadata.directory||candidate.metadata.directory));
    const countryConflict=incoming.country!==candidate.country&&(!proof.samePersistentSource||Boolean(incoming.country&&candidate.country));
    const languageConflict=incoming.language!==candidate.language&&(!proof.samePersistentSource||Boolean(incoming.language&&candidate.language));
    if(editionConflict||countryConflict||languageConflict)return reject('different-live-editions');
  }
  if (proof.userValidated || proof.samePersistentSource || proof.sameVerifiedExternalId || proof.sameDirectoryEdition || proof.sameEpisodeCoordinates && incoming.episode !== null && incoming.season !== null) {
    reasons.push(proof.userValidated ? 'user-validated' : proof.samePersistentSource ? 'persistent-source-link' : proof.sameEpisodeCoordinates ? 'same-parent-and-episode-coordinates' : proof.sameDirectoryEdition ? 'reviewed-directory-edition-and-provider':'verified-external-identifier');
    return { score: 100, level: 'HIGH', apply: true, reasons, candidateId: candidate.id };
  }
  // Provider references (Xtream `tmdb` field) group dubbed and quality copies of one title. Wrong
  // references exist (a sequel id on the first film), so the cleaned title or a known year must agree.
  if ((incoming.kind === 'movie' || incoming.kind === 'series') && incoming.tmdbHint && incoming.tmdbHint === candidate.tmdbHint
    && (incoming.key === candidate.key || incoming.year !== null && incoming.year === candidate.year))
    return { score: 100, level: 'HIGH', apply: true, reasons: ['same-provider-reference', incoming.key === candidate.key ? 'exact-normalized-title' : 'same-year'], candidateId: candidate.id };
  let score = 0;
  if (incoming.key === candidate.key) { score += 55; reasons.push('exact-normalized-title'); }
  else {
    const a = new Set(incoming.key.split(' ')), b = new Set(candidate.key.split(' '));
    const overlap = [...a].filter(t => b.has(t)).length;
    score += Math.round(40 * overlap / Math.max(1, a.size + b.size - overlap)); reasons.push('text-similarity-only');
  }
  if (incoming.year !== null && incoming.year === candidate.year) { score += 15; reasons.push('same-year'); }
  if (incoming.tmdbHint && incoming.tmdbHint === candidate.tmdbHint) { score += 15; reasons.push('unverified-provider-id-hint'); }
  // Without independent identity proof, title/metadata agreement is a proposal at most.
  score = Math.min(config.high - 1, score);
  return { score, level: score >= config.medium ? 'MEDIUM' : 'LOW', apply: false, reasons, candidateId: candidate.id };
}
