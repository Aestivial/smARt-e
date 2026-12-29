// Pass existing Three constructors. No imports, loaders or second Three instance.
type TrackCtor<T> = new (name:string,times:Float32Array,values:Float32Array)=>T;
export function decodeBakedClip<T,V,C,B extends string>(
  three:{QuaternionKeyframeTrack:TrackCtor<T>;VectorKeyframeTrack:TrackCtor<V>;
         AnimationClip:new(name:string,duration:number,tracks:(T|V)[])=>C},
  vrm:{humanoid:{getNormalizedBoneNode(name:B):{uuid:string}|null}},
  bytes:ArrayBuffer, name:string
): C {
  bytes=unpackClip(bytes,name);
  const view=new DataView(bytes);
  let offset=0;
  const u8=()=>view.getUint8(offset++);
  if(view.getUint32(0)!==0x59554931) throw Error("Expected YUI1");
  offset=4;
  const frames=u8(), count=u8(), tracks:(T|V)[]=[];
  const reader=new TextDecoder();
  for(let i=0;i<count;i++){
    const length=u8(), id=reader.decode(new Uint8Array(bytes,offset,length));
    offset+=length;
    const hip=id==="y", stride=hip?3:4;
    const node=vrm.humanoid.getNormalizedBoneNode((hip?"hips":id) as B);
    if(!node) throw Error("Missing bone "+id);
    const n=u8(), times=new Float32Array(n), data=new Float32Array(n*stride);
    if(!n) throw Error("Empty curve");
    for(let k=0;k<n;k++){
      const frame=u8(), base=k*stride;
      if(frame>=frames || (k===0 ? frame!==0 : frame/30<=times[k-1])) throw Error("Bad frame");
      times[k]=frame/30;
      if(hip){
        data[base+1]=view.getFloat32(offset,true);
        offset+=4;
      }else{
        const largest=u8();
        if(largest>3) throw Error("Bad rotation");
        let sum=0,dot=0;
        for(let j=0;j<4;j++) if(j!==largest){
          const v=view.getInt16(offset,true)/(32767*Math.SQRT2);
          offset+=2;
          data[base+j]=v;
          sum+=v*v;
        }
        if(sum>1) throw Error("Bad quaternion");
        data[base+largest]=Math.sqrt(1-sum);
        if(k){
          for(let j=0;j<4;j++) dot+=data[base+j]*data[base+j-4];
          if(dot<0) for(let j=0;j<4;j++) data[base+j]*=-1;
        }
      }
    }
    tracks.push(hip ? new three.VectorKeyframeTrack(node.uuid+".position",times,data)
                    : new three.QuaternionKeyframeTrack(node.uuid+".quaternion",times,data));
  }
  if(offset!==bytes.byteLength) throw Error("Trailing clip data");
  return new three.AnimationClip(name,(frames-1)/30,tracks);
}
/** Expand just the requested clip from the shared YUI2 columns. */
export function unpackClip(bytes:ArrayBuffer,name:string):ArrayBuffer {
  const b=new Uint8Array(bytes), end=b.indexOf(0);
  if(end<5 || new DataView(bytes).getUint32(0)!==0x59554932) throw Error("Expected YUI2");
  const [list,bones]=new TextDecoder().decode(b.subarray(4,end)).split("|");
  const names=list.split(","),ids=bones.split(","), selected=names.indexOf(name);
  if(selected<0) throw Error("Unknown clip "+name);
  const start=end+1+names.length, count=names.length*ids.length;
  let times=start+count, nq=0, ny=0, length=6;
  for(let k=0;k<count;k++){
    const id=ids[k%ids.length],n=b[start+k];
    if(id==="y")ny+=n;else nq+=n;
    if(Math.floor(k/ids.length)===selected)length+=id.length+2+n*(id==="y"?5:8);
  }
  let hip=times+ny+nq, rot=hip+4*ny, low=rot+nq, high=low+3*nq;
  if(high+3*nq!==b.length)throw Error("Bad clip size");
  const out=new Uint8Array(length);
  out.set([89,85,73,49,b[end+1+selected],ids.length]);
  let o=6;
  for(let k=0;k<(selected+1)*ids.length;k++){
    const id=ids[k%ids.length],n=b[start+k];
    if(k<selected*ids.length){
      times+=n;
      if(id==="y")hip+=4*n;
      else {rot+=n;low+=3*n;high+=3*n}
      continue;
    }
    out[o++]=id.length;
    for(let j=0;j<id.length;j++)out[o++]=id.charCodeAt(j);
    out[o++]=n;
    let frame=0;
    const prev=[0,0,0];
    for(let i=0;i<n;i++){
      out[o++]=frame+=b[times++];
      if(id==="y"){
        for(let j=0;j<4;j++)out[o++]=b[hip++];
      }else{
        out[o++]=b[rot++];
        for(let j=0;j<3;j++){
          const x=prev[j]=(prev[j]+b[low++]+(b[high++]<<8))&65535;
          out[o++]=x;out[o++]=x>>8;
        }
      }
    }
  }
  return out.buffer;
}

