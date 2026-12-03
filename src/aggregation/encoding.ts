export type PlaylistDecoder={decode:(bytes?:Uint8Array,options?:{stream?:boolean})=>string};
/** Pure, bounded decoder also usable inside a Worklets runtime (without TextDecoder). */
export function playlistDecoder(charset?:string|null):PlaylistDecoder{
  'worklet';
  const label=charset?.trim().toLowerCase()||'utf-8';
  if(!['utf-8','utf8','utf-16','utf-16le','utf-16be','windows-1252','iso-8859-1'].includes(label))throw new Error('Unsupported playlist encoding. Use UTF-8.');
  const windows=[0x20ac,0x81,0x201a,0x192,0x201e,0x2026,0x2020,0x2021,0x2c6,0x2030,0x160,0x2039,0x152,0x8d,0x17d,0x8f,0x90,0x2018,0x2019,0x201c,0x201d,0x2022,0x2013,0x2014,0x2dc,0x2122,0x161,0x203a,0x153,0x9d,0x17e,0x178];
  const utf16=label.startsWith('utf-16'),big=label==='utf-16be',utf8=label==='utf8'||label==='utf-8';
  let carry:number|null=null,high:number|null=null,first=true,remaining=0,point=0,minimum=0;
  return{decode(bytes=new Uint8Array(0),options={}){
    let output='';const units:number[]=[];
    const append=(code:number)=>{if(first){first=false;if(code===0xfeff)return;}if(code>0xffff){units.push(0xd800+((code-0x10000)>>10),0xdc00+((code-0x10000)&1023));}else units.push(code);if(units.length>=4096){output+=String.fromCharCode(...units);units.length=0;}};
    for(const byte of bytes){
      if(utf8){
        if(remaining){if(byte<0x80||byte>0xbf)throw new Error('Invalid UTF-8 playlist');point=(point<<6)|(byte&63);remaining--;if(!remaining){if(point<minimum||point>0x10ffff||point>=0xd800&&point<=0xdfff)throw new Error('Invalid UTF-8 playlist');append(point);}}
        else if(byte<0x80)append(byte);
        else if(byte>=0xc2&&byte<=0xdf){point=byte&31;remaining=1;minimum=0x80;}
        else if(byte>=0xe0&&byte<=0xef){point=byte&15;remaining=2;minimum=0x800;}
        else if(byte>=0xf0&&byte<=0xf4){point=byte&7;remaining=3;minimum=0x10000;}
        else throw new Error('Invalid UTF-8 playlist');
      }else if(!utf16)append(label==='windows-1252'&&byte>=0x80&&byte<=0x9f?windows[byte-0x80]!:byte);
      else{
        if(carry===null){carry=byte;continue;}
        const code=big?carry*256+byte:byte*256+carry;carry=null;
        if(high!==null){if(code<0xdc00||code>0xdfff)throw new Error('Invalid UTF-16 playlist');append(high);append(code);high=null;}
        else if(code>=0xd800&&code<=0xdbff)high=code;
        else if(code>=0xdc00&&code<=0xdfff)throw new Error('Invalid UTF-16 playlist');
        else append(code);
      }
    }
    if(!options.stream&&(carry!==null||high!==null||remaining))throw new Error('Truncated playlist encoding');
    return output+String.fromCharCode(...units);
  }};
}
export function decodePlaylistBytes(bytes:Uint8Array,charset?:string|null){
  'worklet';
  const bom=bytes[0]===0xff&&bytes[1]===0xfe?'utf-16le':bytes[0]===0xfe&&bytes[1]===0xff?'utf-16be':undefined;
  return playlistDecoder(bom??charset).decode(bytes);
}
