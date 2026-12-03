import { parseM3u } from '../services/m3uParser';
import { stableId } from '../utils/ids';
import { decodePlaylistBytes } from './encoding';
export function parseM3uBytes(bytes:Uint8Array,charset?:string|null){
  'worklet';
  if(bytes.byteLength>25*1024*1024)throw new Error('Playlist exceeds 25 MB');
  const content=decodePlaylistBytes(bytes,charset);
  return{...parseM3u(content),fingerprint:stableId('source',content)};
}
