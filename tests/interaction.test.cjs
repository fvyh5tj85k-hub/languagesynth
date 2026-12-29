const assert = require('node:assert/strict');
require('../music.js'); require('../interaction.js');
const {SequenceBank, PhraseExchange, errorProbability}=globalThis.ZInteraction;
const params=()=>({understanding:100,misunderstanding:100,variation:100,skipChance:60,repeatChance:60,bpm:96});
let count=0;
function test(name, fn){fn();count++;console.log('PASS '+name)}
function fixture(p=params()){
 const calls=[],notes=[],context={currentTime:0};
 const synths=Object.fromEntries(['english','japanese','common'].map(v=>[v,{schedule(...args){calls.push([v,...args])},cancelPrefix(){}}]));
 const memory=new ZMusic.Memory(); const exchange=new PhraseExchange({context,synths},p,memory,{seed:240629,onEvent:e=>notes.push(e)});
 return{exchange,context,calls,notes,memory};
}
function phrase(f,voice='english'){
 [60,64,67].forEach((pitch,i)=>{if(voice==='japanese')pitch+=12;const time=i*.3; f.exchange.begin(voice,pitch,time); const event=f.memory.remember({voice,pitch,step:i*2,duration:1,velocity:.8,phrase:'hand',origin:'manual'}); f.exchange.end(voice,pitch,time+.12,event,time,.12)});
 f.context.currentTime=1.5;f.exchange.update();
}
test('direct reply preserves real onset intervals, durations and ancestry at high U',()=>{
 const f=fixture();phrase(f);const out=f.exchange.lastOutput;
 assert.deepEqual(out.map(e=>e.pitch),[72,76,79]);assert.deepEqual(out.map(e=>Math.round(e.offset*100)),[0,30,60]);assert(out.every(e=>e.seconds===.12&&e.fromEvent));
});
test('reverse reply from Japanese uses English lower register',()=>{const f=fixture();phrase(f,'japanese');assert.deepEqual(f.exchange.lastOutput.map(e=>e.pitch),[60,64,67]);});
test('auto answer OFF, replay and memory clear are bounded and cancelable',()=>{
 const f=fixture();f.exchange.setEnabled(false);phrase(f);assert.equal(f.exchange.jobs.length,0);assert.equal(f.exchange.lastOutput.length,0);
 assert(f.exchange.replay());for(let t=1.5;t<5;t+=.03){f.context.currentTime=t;f.exchange.update()}assert.equal(f.calls.length,3);assert.equal(f.exchange.jobs.length,0);
 f.exchange.clear();assert.equal(f.exchange.lastInput.length,0);assert.equal(f.memory.events.english.length,0);
});
test('an automatic answer never feeds back into another automatic answer',()=>{
 const f=fixture();phrase(f);for(let t=1.5;t<20;t+=.03){f.context.currentTime=t;f.exchange.update()}assert.equal(f.calls.filter(e=>e[0]==='japanese').length,3);assert.equal(f.calls.filter(e=>e[0]==='common').length,2);assert.equal(f.exchange.jobs.length,0);assert.equal(Object.keys(f.exchange.collectors).length,0);
});
test('low U creates controlled variations inside D Dorian; high U has zero error chance',()=>{
 const low={...params(),understanding:0};assert(errorProbability(low)>0.5);assert.equal(errorProbability(params()),0);
 const f=fixture(low);phrase(f);f.exchange.lastOutput.forEach(e=>assert(ZMusic.DORIAN.includes(((e.pitch-2)%12+12)%12)));assert(f.exchange.lastOutput.some(e=>e.error));
});
test('sequence edits, rests, clear, generator and AUTHOR preserve their modes',()=>{
 const bank=new SequenceBank();bank.edit('english',0,67);bank.edit('english',4,null);assert.equal(bank.voices.english.mode,'user');assert.equal(bank.eventsAt(0)[0].pitch,67);
 bank.clear('english');assert.equal(bank.eventsAt(0).length,0);bank.generate('japanese',123);assert(bank.voices.japanese.steps.some(p=>p!==null));assert(bank.valid('japanese',bank.voices.japanese.steps));
 bank.reset('english');assert.equal(bank.voices.english.mode,'author');assert(!bank.eventsAt(0).some(e=>e.voice==='english'));
});
test('SAVE survives a new SequenceBank and LOAD restores exact notes',()=>{
 const map=new Map(),storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};
 const a=new SequenceBank(storage);a.edit('common',7,64);assert(a.save('common'));const b=new SequenceBank(storage);assert(b.load('common'));assert.equal(b.voices.common.steps[7],64);assert.equal(b.voices.common.mode,'user');
});
test('queued act transitions and HOLD do not stop the transport',()=>{
 const context={currentTime:0},p={...params(),...{bpm:96,swing:0,perspective:24,density:40,colour:40,filter:80,englishLevel:.7,japaneseLevel:.6,commonLevel:0,rhythmLevel:.5,tension:10}};
 let stops=0;const audio={context,synths:Object.fromEntries(['english','japanese','common'].map(n=>[n,{schedule(){}}])),drums:{play(){}},stopAll(){stops++}};
 const t=new ZMusic.Transport(audio,p);t.start('dialogue');const firstStops=stops;context.currentTime=.2;t.requestAct(18);assert.equal(t.pendingAct,18);assert.equal(stops,firstStops);
 for(let time=.2;time<3;time+=.025){context.currentTime=time;t.schedule();t.visuals()}
 assert.equal(ZMusic.actAt(t.position()).name,'CONFLICT');assert.equal(stops,firstStops);t.holdAct(true);
 for(let time=3;time<37;time+=.025){context.currentTime=time;t.schedule();t.visuals()}
 assert.equal(ZMusic.actAt(t.position()).name,'CONFLICT');assert.equal(stops,firstStops);t.stop();
});
console.log(JSON.stringify({passed:count}));
