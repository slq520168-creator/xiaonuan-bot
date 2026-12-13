import { DurableObject } from 'cloudflare:workers';
import {createBot} from '../bot.cjs';
function json(body,status=200){return Response.json(body,{status,headers:{'Cache-Control':'no-store'}})}
function baseUrl(env,request){
 const configured=String(env.PUBLIC_BASE_URL||'').trim();
 if(configured)return configured.replace(/\/+$/,'');
 if(request?.url)return new URL(request.url).origin;
 return 'https://xiaonuan-bot.slq520168.workers.dev';
}
async function webhookSecret(env){
 if(env.WEBHOOK_SECRET)return String(env.WEBHOOK_SECRET);
 if(!env.BOT_TOKEN)return '';
 const bytes=new TextEncoder().encode('xiaonuan-webhook:'+String(env.BOT_TOKEN));
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
 return Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
}
async function telegram(env,method,payload){
 if(!env.BOT_TOKEN)throw new Error('BOT_TOKEN not configured');
 const response=await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload||{})
 });
 const data=await response.json().catch(()=>({}));
 if(!response.ok||!data?.ok)throw new Error(`telegram_${method}_failed`);
 return data;
}
async function ensureTelegram(request,env,{force=false}={}){
 if(!env.BOT_TOKEN)return {ok:false,configured:false,error:'BOT_TOKEN not configured'};
 const webhook=baseUrl(env,request)+'/webhook';
 try{
  const infoBefore=await telegram(env,'getWebhookInfo',{});
  const me=request?await telegram(env,'getMe',{}).catch(()=>({result:{}})):null;
  const current=String(infoBefore?.result?.url||'');
  if(force||current!==webhook){
   const secret=await webhookSecret(env);
   await telegram(env,'setWebhook',{url:webhook,secret_token:secret,drop_pending_updates:false,allowed_updates:['message','edited_message']});
  }
  const info=force||current!==webhook?await telegram(env,'getWebhookInfo',{}):infoBefore;
  const result=info?.result||{},bot=me?.result||{};
  return {
   ok:String(result.url||'')===webhook,
   configured:true,
   webhook,
   telegramUrl:String(result.url||''),
   pending:Number(result.pending_update_count||0),
   lastError:String(result.last_error_message||''),
   bot:{username:String(bot.username||''),canJoinGroups:bot.can_join_groups!==false,canReadAllGroupMessages:Boolean(bot.can_read_all_group_messages)}
  };
 }catch{
  return {ok:false,configured:true,webhook,error:'Telegram webhook setup failed'};
 }
}
async function setupTelegram(request,env){
 const status=await ensureTelegram(request,env,{force:true});
 return json({service:'xiaonuan-bot',telegram:status.ok?'configured':'error',...status},status.ok?200:503);
}
export class BotChat extends DurableObject {
 constructor(ctx,env){
  super(ctx,env);
  this.tail=Promise.resolve();
  this.ready=ctx.blockConcurrencyWhile(async()=>{
   const stored=await ctx.storage.list({prefix:'state:'}),mem=new Map(),learned=new Map();
   for(const [key,value]of stored){if(key.startsWith('state:mem:'))mem.set(key.slice(10),value);else if(key.startsWith('state:learned:'))learned.set(key.slice(14),value)}
   this.bot=createBot(env,{mem,learned});
  });
 }
 async fetch(request){
  await this.ready;
  let update;
  try{update=await request.json()}catch{return json({error:'Invalid JSON'},400)}
  const pending=this.tail.then(()=>this.processUpdate(update));
  this.tail=pending.catch(()=>{});
  this.ctx.waitUntil(this.tail);
  return pending;
 }
 async processUpdate(update){
  const id=String(update.update_id??'');
  if(id&&await this.ctx.storage.get('done:'+id))return json({ok:true,duplicate:true});
  const outcome=await this.bot.handle(update);
  const before=await this.ctx.storage.list({prefix:'state:'}),next=new Map();
  for(const [key,value]of this.bot.mem)next.set('state:mem:'+key,value);
  for(const [key,value]of this.bot.learned)next.set('state:learned:'+key,value);
  for(const [key,value]of next)if(JSON.stringify(before.get(key))!==JSON.stringify(value))await this.ctx.storage.put(key,value);
  for(const key of before.keys())if(!next.has(key))await this.ctx.storage.delete(key);
  if(id){await this.ctx.storage.put('done:'+id,Date.now());const done=await this.ctx.storage.list({prefix:'done:'});for(const [key,time]of done)if(Date.now()-time>86400000)await this.ctx.storage.delete(key)}
  return json({ok:true,...(outcome?.status==='model_unavailable'?{reply:'unavailable',causes:outcome.failures}:{})});
 }
}
export default {
 async fetch(request,env,ctx){
  const path=new URL(request.url).pathname;
  if(path==='/'&&['GET','HEAD'].includes(request.method)){
   if(request.method==='HEAD')return new Response(null,{status:200,headers:{'Cache-Control':'no-store'}});
   const telegramStatus=await ensureTelegram(request,env);
   return json({ok:true,service:'xiaonuan-bot',runtime:'cloudflare-worker',configured:Boolean(env.BOT_TOKEN),telegram:telegramStatus});
  }
  if(path==='/health'&&['GET','HEAD'].includes(request.method)){
   if(request.method==='HEAD')return new Response(null,{status:200,headers:{'Cache-Control':'no-store'}});
   const telegramStatus=await ensureTelegram(request,env);
   return json({ok:true,service:'xiaonuan-bot',configured:Boolean(env.BOT_TOKEN),telegram:telegramStatus});
  }
  if(path==='/setup'&&request.method==='GET')return setupTelegram(request,env);
  if(path!=='/webhook')return json({error:'Not found'},404);
  if(request.method!=='POST')return json({error:'Method not allowed'},405);
  if(!env.BOT_TOKEN)return json({error:'Service not configured'},503);
  const secret=await webhookSecret(env);
  if(request.headers.get('X-Telegram-Bot-Api-Secret-Token')!==secret)return json({error:'Unauthorized'},401);
  let raw='';
  try{raw=await request.text()}catch{return json({error:'Invalid body'},400)}
  if(new TextEncoder().encode(raw).byteLength>65536)return json({error:'Request too large'},413);
  let update;try{update=JSON.parse(raw)}catch{return json({error:'Invalid JSON'},400)}
  const chatId=update?.message?.chat?.id??update?.edited_message?.chat?.id;
  if(!chatId)return json({ok:true,ignored:true});
  const internal=new Request('https://bot.internal/update',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(update)});
  return env.CHATS.get(env.CHATS.idFromName(String(chatId))).fetch(internal);
 },
 async scheduled(event,env,ctx){
  ctx.waitUntil(ensureTelegram(null,env).catch(()=>null));
 }
};
