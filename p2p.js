// Grand Thief Asif: link-only multiplayer for the GitHub Pages build.
// Anyone who opens the page joins one shared city. No accounts, no game server.
// Players find each other through free public MQTT brokers (signaling), then talk
// directly over WebRTC data channels. If two players can't link directly (some
// mobile networks), their state is relayed through the brokers at a lower rate.
// It exposes window.CITY_ROOM(), which returns an object shaped like the room the
// Claude artifact build uses, so the game code is the same in both builds.
(function(){
'use strict';
const APP='grandthiefasif/banani/v1';
// shiftr.io listens on the normal web port 443, which phone networks and office/school Wi-Fi don't block.
// The other three use ports (8084, 8884, 8081) that many networks block, so on their own players could end up alone.
const BROKERS=[{url:'wss://public.cloud.shiftr.io',user:'public',pass:'public'},{url:'wss://broker.emqx.io:8084/mqtt'},{url:'wss://broker.hivemq.com:8884/mqtt'},{url:'wss://test.mosquitto.org:8081/mqtt'}];
const ICE=[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun.cloudflare.com:3478'}];
const MAXMSG=8192,PEER_TIMEOUT=9000,DIRECT_WAIT=9000,RETRY=15000;
const enc=new TextEncoder(),dec=new TextDecoder();
const rid=n=>{const a=new Uint8Array(n);crypto.getRandomValues(a);return Array.from(a,b=>'abcdefghijkmnpqrstuvwxyz23456789'[b&31]).join('')};

// ---------- a very small MQTT 3.1.1 client over WebSocket (QoS 0 only) ----------
function varint(n){const o=[];do{let b=n&127;n>>>=7;if(n)b|=128;o.push(b)}while(n);return o}
function str(s){const b=enc.encode(s);return[b.length>>8,b.length&255,...b]}
function packet(type,body){return new Uint8Array([type,...varint(body.length),...body])}
function mqConnect(cid,user,pass){return packet(0x10,[...str('MQTT'),4,user?0xC2:0x02,0,30,...str(cid),...(user?[...str(user),...str(pass||'')]:[])])}
function mqSub(id,topics){const b=[id>>8,id&255];for(const t of topics)b.push(...str(t),0);return packet(0x82,b)}
function mqPub(topic,payload){const t=str(topic),p=enc.encode(payload);const head=[0x30,...varint(t.length+p.length)];const o=new Uint8Array(head.length+t.length+p.length);o.set(head,0);o.set(t,head.length);o.set(p,head.length+t.length);return o}
// parse as many whole packets as the buffer holds; returns [packets, leftover]
function mqParse(buf){const out=[];let i=0;
  while(i<buf.length){const start=i,type=buf[i];let len=0,mul=1,j=i+1,ok=false;
    for(let k=0;k<4&&j<buf.length;k++,j++){len+=(buf[j]&127)*mul;mul*=128;if(!(buf[j]&128)){ok=true;j++;break}}
    if(!ok||j+len>buf.length){return[out,buf.slice(start)]}
    out.push({type:type>>4,flags:type&15,body:buf.subarray(j,j+len)});i=j+len}
  return[out,new Uint8Array(0)]}
function mqPublishOf(p){const b=p.body;const tl=(b[0]<<8)|b[1];const topic=dec.decode(b.subarray(2,2+tl));let o=2+tl;if((p.flags>>1)&3)o+=2;return{topic,payload:b.subarray(o)}}

class Broker{
  constructor(b,cid,subs,onMsg,onState){this.url=b.url;this.user=b.user;this.pass=b.pass;this.cid=cid;this.subs=subs;this.onMsg=onMsg;this.onState=onState;this.ok=false;this.buf=new Uint8Array(0);this.tries=0;this.open()}
  open(){if(this.closed)return;let ws;try{ws=new WebSocket(this.url,['mqtt'])}catch(e){this.later();return}
    this.ws=ws;ws.binaryType='arraybuffer';
    ws.onopen=()=>{try{ws.send(mqConnect(this.cid,this.user,this.pass))}catch(e){}};
    ws.onmessage=e=>{if(!(e.data instanceof ArrayBuffer))return;const a=new Uint8Array(e.data);const m=new Uint8Array(this.buf.length+a.length);m.set(this.buf);m.set(a,this.buf.length);
      const[ps,rest]=mqParse(m);this.buf=rest;if(this.buf.length>65536)this.buf=new Uint8Array(0);
      for(const p of ps){if(p.type===2){if(p.body[1]===0){this.ok=true;this.tries=0;ws.send(mqSub(1,this.subs));this.ping=setInterval(()=>{try{ws.send(new Uint8Array([0xC0,0]))}catch(e){}},20000);this.onState()}}
        else if(p.type===3){const{topic,payload}=mqPublishOf(p);if(payload.length<=MAXMSG)this.onMsg(topic,payload)}}};
    ws.onclose=ws.onerror=()=>{if(this.ws!==ws)return;this.ws=null;clearInterval(this.ping);const was=this.ok;this.ok=false;if(was)this.onState();this.later()}}
  later(){if(this.closed)return;this.tries++;setTimeout(()=>this.open(),Math.min(30000,1500*this.tries))}
  pub(topic,obj){if(!this.ok||!this.ws)return;try{this.ws.send(mqPub(topic,JSON.stringify(obj)))}catch(e){}}
  close(){this.closed=true;clearInterval(this.ping);try{this.ws&&this.ws.close()}catch(e){}}
}

// ---------- the room ----------
function makeRoom(){
  const me=rid(12),peers=new Map(),seenMsg=new Set();
  const peerCbs=[],connCbs=[],errCbs=[];
  let mine=null,seq=0,lastBcast=0,connected=false,joined=[],left=[],flushT=0;
  const subs=[APP+'/st',APP+'/to/'+me];
  const brokers=BROKERS.map(u=>new Broker(u,'city'+me+rid(4),subs,onBrokerMsg,onBrokerState));
  const live=()=>brokers.some(b=>b.ok);
  const failT=setTimeout(()=>{if(!live())errCbs.forEach(f=>f({code:'no_signal'}))},20000);
  function onBrokerState(){const c=live();if(c)clearTimeout(failT);if(c!==connected){connected=c;connCbs.forEach(f=>f(c))}}
  function pubAll(topic,obj){for(const b of brokers)b.pub(topic,obj)}
  function send(to,obj){obj.f=me;obj.m=rid(8);pubAll(APP+'/to/'+to,obj)}
  function onBrokerMsg(topic,bytes){let o;try{o=JSON.parse(dec.decode(bytes))}catch(e){return}
    if(!o||typeof o!=='object'||typeof o.f!=='string'||o.f===me||o.f.length>24)return;
    if(topic===APP+'/st'){if(o.bye){drop(o.f);return}gotState(o.f,o,false);return}
    if(topic!==APP+'/to/'+me||typeof o.m!=='string')return;
    if(seenMsg.has(o.m))return;seenMsg.add(o.m);if(seenMsg.size>500)seenMsg.clear();
    if(o.t==='o'&&typeof o.sdp==='string'&&o.sdp.length<MAXMSG)answer(o.f,o.sdp,String(o.r||''));
    else if(o.t==='a'&&typeof o.sdp==='string'){const p=peers.get(o.f);if(p&&p.pc&&p.pc.signalingState==='have-local-offer'&&p.offerId===o.r)p.pc.setRemoteDescription({type:'answer',sdp:o.sdp}).catch(()=>{})}}
  function peerOf(id){let p=peers.get(id);if(!p){p={id,first:Date.now(),seen:Date.now(),seq:-1,presence:null,pc:null,dc:null,tried:0};peers.set(id,p);joined.push(p)}return p}
  function gotState(id,o,direct){const p=peerOf(id);p.seen=Date.now();
    const q=typeof o.q==='number'?o.q:0;if(o.p&&typeof o.p==='object'&&(q>p.seq||q<p.seq-1000)){p.seq=q;p.presence=o.p;p.updatedAt=Date.now();queue()}
    if(!direct)link(p)}
  function dcOpen(p){return p.dc&&p.dc.readyState==='open'}
  function link(p){// lower id starts the connection, so only one side ever offers
    if(typeof RTCPeerConnection!=='function'||me>p.id||dcOpen(p))return;
    const now=Date.now();if(p.pc&&now-p.tried<RETRY)return;p.tried=now;closePc(p);offer(p)}
  function closePc(p){try{p.dc&&p.dc.close()}catch(e){}try{p.pc&&p.pc.close()}catch(e){}p.dc=null;p.pc=null}
  function gathered(pc){return new Promise(r=>{if(pc.iceGatheringState==='complete')return r();const t=setTimeout(r,2500);pc.addEventListener('icegatheringstatechange',()=>{if(pc.iceGatheringState==='complete'){clearTimeout(t);r()}})})}
  function wire(p,dc){p.dc=dc;dc.onmessage=e=>{if(typeof e.data!=='string'||e.data.length>MAXMSG)return;let o;try{o=JSON.parse(e.data)}catch(x){return}if(o&&typeof o==='object')gotState(p.id,o,true)};dc.onclose=()=>{if(p.dc===dc)p.dc=null}}
  async function offer(p){try{const pc=new RTCPeerConnection({iceServers:ICE});p.pc=pc;wire(p,pc.createDataChannel('g',{ordered:false,maxRetransmits:0}));
      await pc.setLocalDescription(await pc.createOffer());await gathered(pc);if(p.pc!==pc)return;p.offerId=rid(6);
      send(p.id,{t:'o',r:p.offerId,sdp:pc.localDescription.sdp})}catch(e){}}
  async function answer(id,sdp,r){const p=peerOf(id);p.seen=Date.now();if(me<id)return; // only the higher id answers
    closePc(p);try{const pc=new RTCPeerConnection({iceServers:ICE});p.pc=pc;pc.ondatachannel=e=>wire(p,e.channel);
      await pc.setRemoteDescription({type:'offer',sdp});await pc.setLocalDescription(await pc.createAnswer());await gathered(pc);if(p.pc!==pc)return;
      send(id,{t:'a',r,sdp:pc.localDescription.sdp})}catch(e){}}
  function drop(id){const p=peers.get(id);if(!p)return;closePc(p);peers.delete(id);left.push(p);queue()}
  function queue(){if(!flushT)flushT=setTimeout(flush,0)}
  function flush(){flushT=0;const list=[{peer:me,sameTab:true,kind:'viewer',presence:mine,updatedAt:Date.now()}];
    for(const p of peers.values())if(p.presence)list.push({peer:p.id,sameTab:false,kind:'viewer',presence:p.presence,updatedAt:p.updatedAt||0});
    const ch={peers:list,joined:joined.filter(p=>p.presence).map(p=>({peer:p.id,presence:p.presence})),left:left.map(p=>({peer:p.id}))};
    joined=joined.filter(p=>!p.presence);left=[];peerCbs.forEach(f=>f(ch))}
  setInterval(()=>{const now=Date.now();for(const p of [...peers.values()])if(now-p.seen>PEER_TIMEOUT)drop(p.id);
    if(mine&&now-lastBcast>1000)bcast(now)},500);
  function bcast(now){lastBcast=now;pubAll(APP+'/st',{f:me,q:seq,p:mine})}
  addEventListener('pagehide',()=>{pubAll(APP+'/st',{f:me,bye:1})});
  return{
    get self(){return me},
    presence(p){mine=p;seq++;const now=Date.now(),msg=JSON.stringify({f:me,q:seq,p});let relay=false;
      for(const x of peers.values()){if(dcOpen(x)){try{x.dc.send(msg)}catch(e){}}else if(now-x.first>DIRECT_WAIT||typeof RTCPeerConnection!=='function')relay=true}
      // relay through the brokers for anyone we can't reach directly (about 8 times a second), else a heartbeat each second
      if(relay?now-lastBcast>120:now-lastBcast>1000)bcast(now);
      if(!peerCbs.done){peerCbs.done=1;queue()}return Promise.resolve()},
    onPeers(f,err){peerCbs.push(f);if(err)errCbs.push(err);queue();return()=>{}},
    onConnection(f,err){connCbs.push(f);if(err)errCbs.push(err);setTimeout(()=>f(live()),0);return()=>{}},
    connected:live,
    direct(){let n=0;for(const p of peers.values())if(dcOpen(p))n++;return n},
    close(){for(const b of brokers)b.close();for(const p of peers.values())closePc(p)},
    _test:{peers,brokers,mqConnect,mqSub,mqPub,mqParse,mqPublishOf}
  };
}
let one=null;
window.CITY_ROOM=async()=>{if(typeof WebSocket!=='function')return null;if(!one)one=makeRoom();return one};
window.CITY_P2P_TEST={mqConnect,mqSub,mqPub,mqParse,mqPublishOf,makeRoom};
})();
