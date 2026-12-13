const fs=require('fs'),test=require('node:test'),assert=require('node:assert/strict');
const read=p=>fs.readFileSync(p,'utf8');
function range(s,a,b){let i=s.indexOf(a),j=s.indexOf(b,i+1);assert.ok(i>=0&&j>i,a);return s.slice(i,j)}
test('Xiaonuan healthy check once, repair only confirmed mismatch',async()=>{
 const s=read('cloudflare/worker.mjs');let calls=[],wrong=false;
 const f=new Function('telegram','baseUrl','webhookSecret',range(s,'async function ensureTelegram','async function setupTelegram')+'return ensureTelegram')(async(e,m)=>{calls.push(m);if(m==='setWebhook')wrong=false;return {result:{url:wrong?'':'x/webhook'}}},()=> 'x',()=> 'secret');
 await f(null,{BOT_TOKEN:'test'});assert.deepEqual(calls,['getWebhookInfo']);calls=[];wrong=true;await f(null,{BOT_TOKEN:'test'});assert.deepEqual(calls,['getWebhookInfo','setWebhook','getWebhookInfo']);
 calls=[];await f({},{BOT_TOKEN:'test'});assert.deepEqual(calls,['getWebhookInfo','getMe']);
});
