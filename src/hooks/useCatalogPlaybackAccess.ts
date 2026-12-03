import { useEffect,useState } from 'react';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { subscribeCatalogInvalidation } from '../services/catalogInvalidation';
/** Revoke an already-open player when parental access expires or a classification changes. */
export function useCatalogPlaybackAccess(kind:string,id:string|undefined){
  const [state,setState]=useState({id:'',blocked:false});
  useEffect(()=>{let active=true;const verify=()=>{if(id)void aggregationRepository.canPlay(kind,id).then(allowed=>{if(active)setState({id,blocked:!allowed});}).catch(()=>{if(active)setState({id:id??'',blocked:true});});};const unsubscribe=subscribeCatalogInvalidation(verify);return()=>{active=false;unsubscribe();};},[kind,id]);
  return state.id===id&&state.blocked;
}
