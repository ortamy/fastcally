'use strict';
// Deterministic in-memory execution of the actual server handlers. No sockets,
// camera, microphone, network, real credentials, or recording. This complements
// (does not replace) the real Socket.IO loopback regression suite.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

function setup(){
  let now=0, sequence=0, serial=0;
  const timers=new Map(), deliveries=[], handlers=new Map();
  const monitors={use(fn){this.auth=fn},on(){},emit(event,payload){deliveries.push({to:'monitor',event,payload})}};
  function fakeExpress(){return {disable(){},use(){},get(){}}}
  fakeExpress.static=()=>()=>{};
  class FakeIO {
    constructor(_server,options){this.options=options;this.sockets={sockets:new Map()}}
    of(){return monitors}
    on(event,fn){handlers.set(event,fn)}
    to(id){return {emit(event,payload){deliveries.push({to:id,event,payload})}}}
  }
  const deps={path,fs:{readFileSync:()=>''},http:{createServer:()=>({on(){}})},crypto:{
    createHash:crypto.createHash,timingSafeEqual:crypto.timingSafeEqual,
    randomBytes(n){return Buffer.from(String(++serial).padStart(n*2,'0'),'hex')}
  },express:fakeExpress,'socket.io':{Server:FakeIO}};
  const module={exports:{}};
  const context={module,require(name){assert.ok(Object.hasOwn(deps,name),'unexpected dependency: '+name);return deps[name]},
    __dirname:'/offline-test',process:{env:{}},URL,
    setTimeout(fn,delay){const t={id:++sequence,unref(){}};timers.set(t,{fn,at:now+delay});return t},
    clearTimeout(t){timers.delete(t)}};
  vm.runInNewContext(source,context,{filename:'server.js',timeout:1000,
    contextCodeGeneration:{strings:false,wasm:false}});
  const server=module.exports.createServer({now:()=>now,reconnectGraceMs:10,inviteTtlMs:100,attemptLimit:100,
    monitorToken:'test-only-not-a-real-token-0000000'});
  function socket(id){
    const events=new Map();
    const s={id,data:{},handshake:{address:id},on(event,fn){events.set(event,fn)},
      emit(event,payload){deliveries.push({to:id,event,payload})},
      call(event,...args){let answer;assert.ok(events.has(event));events.get(event)(...args,r=>answer=r);return answer},
      disconnect(){events.get('disconnect')();server.io.sockets.sockets.delete(id)}};
    server.io.sockets.sockets.set(id,s);handlers.get('connection')(s);return s;
  }
  function advance(ms){
    const target=now+ms;
    for(;;){
      const next=[...timers.entries()].filter(([,t])=>t.at<=target)
        .sort((a,b)=>a[1].at-b[1].at||a[0].id-b[0].id)[0];
      if(!next)break;
      now=next[1].at;timers.delete(next[0]);next[1].fn();
    }
    now=target;
  }
  return {socket,advance,deliveries,monitors};
}
function pair(){const h=setup(), a=h.socket('a'),b=h.socket('b'),c=h.socket('c');
  const made=a.call('create-session'), joined=b.call('join-session',made.code);
  assert.match(made.code,/^[0-9a-f]{32}$/);assert.equal(joined.success,true);
  return {...h,a,b,c,made,joined};
}
test('invite remains one-use after disconnect, and incorrect resume cannot occupy vacant slot',()=>{
  const h=pair();h.b.disconnect();
  assert.ok(h.c.call('join-session',h.made.code).error);
  assert.ok(h.c.call('rejoin-session',h.made.code,'wrong').error);
  assert.ok(h.c.call('rejoin-session',h.made.code,h.made.resumeToken).error);
  assert.equal(h.c.call('rejoin-session',h.made.code,h.joined.resumeToken).success,true);
});
test('exact expiry boundary and deterministic grace expiry',()=>{
  const h=setup(), a=h.socket('a'), b=h.socket('b');
  const created=a.call('create-session');h.advance(100);
  assert.ok(b.call('join-session',created.code).error);
  const x=pair();x.b.disconnect();x.advance(10);
  assert.ok(x.c.call('rejoin-session',x.made.code,x.joined.resumeToken).error);
  assert.equal(x.deliveries.some(d=>d.to==='a'&&d.event==='call-ended'),true);
});
test('signaling forwards only matched peer for each event, rejecting strangers and malformed input',()=>{
  const h=pair();
  for(const [event,field] of [['offer','offer'],['answer','answer'],['ice-candidate','candidate']]){
    const start=h.deliveries.length;
    h.a.call(event,{target:'c',[field]:{}});
    h.c.call(event,{target:'a',[field]:{}});
    h.a.call(event,{target:'b',[field]:'invalid'});
    h.a.call(event,null);
    assert.equal(h.deliveries.length,start);
    h.a.call(event,{target:'b',[field]:{sample:'synthetic'}});
    const d=h.deliveries.at(-1);assert.equal(h.deliveries.length,start+1);
    assert.equal(d.to,'b');assert.equal(d.event,event);assert.equal(d.payload.sender,'a');
    assert.equal(d.payload[field].sample,'synthetic');
  }
});
test('a live participant cannot be displaced, and an outsider cannot end another call',()=>{
  const h=pair();
  assert.ok(h.c.call('rejoin-session',h.made.code,h.joined.resumeToken).error);
  const before=h.deliveries.length;h.c.call('end-call');assert.equal(h.deliveries.length,before);
  h.b.call('end-call');assert.ok(h.c.call('rejoin-session',h.made.code,h.joined.resumeToken).error);
});
test('monitor receives counts and opaque IDs, never invite/resume codes',()=>{
  const h=pair();const d=h.deliveries.filter(x=>x.to==='monitor').at(-1);
  assert.equal(d.payload[0].participants,2);
  assert.deepEqual(Object.keys(d.payload[0]).sort(),['createdAt','id','participants']);
  const wire=JSON.stringify(d.payload);
  for(const token of [h.made.code,h.made.resumeToken,h.joined.resumeToken])assert.ok(!wire.includes(token));
});
