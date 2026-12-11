import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const bg=readFileSync(new URL('../browser-extension/chat-health/background.js',import.meta.url),'utf8');
const source=bg.slice(bg.indexOf('async function saveImagePageOperation('),bg.indexOf('async function executeSaveImage('));
const url='https://example.test/gallery';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/NrcAAAAASUVORK5CYII=','base64');

function world() {
  let now=1000, onTick=()=>{};
  const waits=[], images=[], fetched=[];
  const window={innerWidth:500,innerHeight:500,getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'}),
    fetch:async src=>{fetched.push(src);return new Response(png,{headers:{'content-type':'image/png'}});}};
  const document={defaultView:window,querySelectorAll:s=>s==='*'||s==='img'?images:[]};
  function node(src,{alt='Generated image 1',complete=true,left=1000,width=100}={}) {
    return {tagName:'IMG',ownerDocument:document,isConnected:true,complete,naturalWidth:1448,naturalHeight:1086,currentSrc:src,
      getAttribute:key=>key==='alt'?alt:null,getBoundingClientRect:()=>({left,right:left+width,top:0,bottom:width})};
  }
  class FileReader {
    readAsDataURL(blob){blob.arrayBuffer().then(bytes=>{this.result='data:'+blob.type+';base64,'+Buffer.from(bytes).toString('base64');this.onload();});}
  }
  const run=vm.runInNewContext(source+'\nsaveImagePageOperation',{document,window,location:{href:url},Blob,FileReader,
    Date:{now:()=>now},setTimeout(fn,ms){waits.push(ms);now+=ms;onTick();fn();}});
  return {images,node,waits,fetched,tick(fn){onTick=fn;},run:options=>run({expectedUrl:url,...options})};
}

test('explicit alt_contains selects one loaded hidden distinct source, including identical-src copies',async()=>{
  const w=world();
  w.images.push(w.node('blob:target'),w.node('blob:target'),w.node('blob:other',{alt:'Different image'}));
  const r=await w.run({altContains:'generated IMAGE 1'});
  assert.equal(r.ok,true);assert.equal(r.candidates,1);assert.equal(r.naturalWidth,1448);assert.equal(r.naturalHeight,1086);
  assert.deepEqual(w.fetched,['blob:target']);assert.equal(w.waits.length,0);
});
test('explicit alt_contains refuses multiple loaded hidden sources without fetching',async()=>{
  const w=world();w.images.push(w.node('blob:first'),w.node('blob:second'));
  const r=await w.run({altContains:'Generated image'});
  assert.equal(r.error,'image_not_found');assert.equal(r.reason,'multiple_matches');assert.equal(w.fetched.length,0);
});
test('largest visible match has precedence over hidden matches',async()=>{
  const w=world();w.images.push(w.node('blob:small',{left:0,width:50}),w.node('blob:large',{left:0,width:300}),w.node('blob:hidden'));
  const r=await w.run({altContains:'Generated image'});
  assert.equal(r.ok,true);assert.equal(r.candidates,2);assert.deepEqual(w.fetched,['blob:large']);
});
test('no alt_contains never guesses a hidden image; polling remains bounded',async()=>{
  const w=world();w.images.push(w.node('blob:hidden'));
  const r=await w.run({});
  assert.equal(r.error,'image_not_found');assert.equal(r.reason,'target_missing');assert.equal(w.fetched.length,0);
  assert.equal(w.waits.reduce((a,b)=>a+b,0),15000);
});
test('explicit alt_contains waits until hidden image is fully loaded',async()=>{
  const w=world();w.images.push(w.node('blob:late',{complete:false}));
  w.tick(()=>{if(w.waits.length===2)w.images[0].complete=true;});
  const r=await w.run({altContains:'Generated image 1'});
  assert.equal(r.ok,true);assert.deepEqual(w.waits,[500,500]);assert.deepEqual(w.fetched,['blob:late']);
});
