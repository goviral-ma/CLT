import Fastify, { type FastifyRequest } from 'fastify';
import websocket from '@fastify/websocket';
import staticFiles from '@fastify/static';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { validateObject, canonicalHash } from '@clt/spec';
import { Engine } from './engine.js';
import { ruleCaptureSchema, projectIdentitySchema } from './rule-capture.js';
import { shutdownKernel } from '@clt/verification';

const identifier=z.string().min(1).max(200);
const revision=z.number().int().nonnegative();
function same(a:string,b:string){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
export async function createServer(engine:Engine,options:{token?:string;explorerDir?:string;port?:number}={}) {
  const token=options.token??randomBytes(32).toString('hex');
  const app=Fastify({logger:false,bodyLimit:2*1024*1024,requestTimeout:15000});
  let origins=new Set<string>();let hosts=new Set(['localhost','127.0.0.1']);
  const authorized=(req:FastifyRequest)=>{
    const bearer=req.headers.authorization?.startsWith('Bearer ')?req.headers.authorization.slice(7):'';
    const cookie=req.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith('clt_session='))?.slice(12)??'';
    return same(bearer,token)||same(cookie,token);
  };
  app.addHook('onRequest',async(req,reply)=>{
    if(!hosts.has(req.headers.host??'')){reply.code(403);throw new Error('FORBIDDEN_HOST');}
    if(req.headers.origin&&!origins.has(req.headers.origin)){reply.code(403);throw new Error('FORBIDDEN_ORIGIN');}
    reply.header('X-Content-Type-Options','nosniff');reply.header('Referrer-Policy','no-referrer');
    reply.header('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if(req.url.startsWith('/v1/')&&req.url.split('?')[0]!=='/v1/session'&&!authorized(req)){reply.code(401);throw new Error('UNAUTHORIZED: local session credential required');}
    if(req.url.startsWith('/v1/'))reply.header('Cache-Control','no-store');
  });
  app.setErrorHandler((error,req,reply)=>{
    const message=error instanceof z.ZodError?'Request validation failed':error instanceof Error?error.message:String(error);
    const suppliedCode=(error as {code?:unknown})?.code;
    const code=error instanceof z.ZodError?'INVALID_REQUEST':typeof suppliedCode==='string'?suppliedCode:message.split(':')[0]?.replaceAll(' ','_')??'INTERNAL_ERROR';
    const status=reply.statusCode>=400?reply.statusCode:code.includes('CONFLICT')?409:code.includes('NOT_FOUND')?404:code==='PROJECT_MISMATCH'?409:code.startsWith('INVALID_')||code.startsWith('UNSUPPORTED_')||code==='PATH_ESCAPE'||code==='DUPLICATE_KNOWLEDGE'||code.includes('REQUIRED')?400:500;
    reply.code(status).send({code,message,retryable:status===409,details:error instanceof z.ZodError?{issues:error.issues}:undefined});
  });
  const parseFilter=(value:string)=>{try{return JSON.parse(value);}catch{throw new Error('INVALID_FILTER: scope/include must be JSON arrays');}};
  const id=(req:FastifyRequest)=>identifier.parse((req.params as {id?:string}).id);
  const query=(req:FastifyRequest)=>req.query as Record<string,string|undefined>;
  const cursor=(req:FastifyRequest)=>z.coerce.number().int().min(0).default(0).parse(query(req).after);
  const limit=(req:FastifyRequest)=>z.coerce.number().int().min(1).max(500).default(100).parse(query(req).limit);
  const pending=new Map<string,{hash:string;promise:Promise<unknown>}>();
  const write=async(req:FastifyRequest,action:()=>Promise<unknown>)=>{
    const key=req.headers['idempotency-key'];
    if(key!==undefined&&(typeof key!=='string'||key.length>200))throw new Error('INVALID_REQUEST: idempotency key');
    const hash=canonicalHash({url:req.url,body:req.body??null});
    if(key){
      const running=pending.get(key);if(running){if(running.hash!==hash)throw new Error('CONFLICT: idempotency key reused with different input');return running.promise;}
      const previous=engine.journal.replay(Math.max(0,engine.journal.lastSeq-10000),10000).find(e=>e.type==='request.completed'&&e.payload.key===key);
      if(previous){if(previous.payload.hash!==hash)throw new Error('CONFLICT: idempotency key reused with different input');return previous.payload.response;}
    }
    const promise=(async()=>{const response=await action();if(key)engine.event('request.completed',{key,hash,response});return response;})();
    if(key)pending.set(key,{hash,promise});
    try{return await promise;}finally{if(key)pending.delete(key);}
  };
  app.post('/v1/session',async(req,reply)=>{
    if(!req.headers.authorization||!authorized(req)){reply.code(401);throw new Error('UNAUTHORIZED');}
    reply.header('Set-Cookie',`clt_session=${token}; HttpOnly; SameSite=Strict; Path=/`);return {connected:true};
  });
  app.get('/v1/health',async()=>({state:engine.analysisState.complete?'ready':'reconciliation_pending',project:engine.projectIdentity(),project_id:engine.dna.identity.project_id,pid:process.pid,last_seq:engine.journal.lastSeq,diagnostics:engine.diagnostics,capabilities:engine.capabilities()}));
  app.get('/v1/projects',async()=>[{id:engine.dna.identity.project_id,name:engine.dna.identity.name,root:engine.root}]);
  app.get('/v1/diagnostics/summary',async()=>engine.diagnosticSummary());
  app.get('/v1/snapshot',async()=>engine.snapshot());
  app.get('/v1/dna',async()=>({dna:engine.dna,hash:canonicalHash(engine.dna)}));
  app.get('/v1/objects',async(req)=>({items:engine.snapshot().objects.filter(o=>!query(req).kind||o.kind===query(req).kind).slice(cursor(req),cursor(req)+limit(req)),total:engine.objects.length}));
  app.get('/v1/objects/:id',async(req,reply)=>{const record=await engine.store.getObject(id(req),query(req).revision?z.coerce.number().int().positive().parse(query(req).revision):undefined);if(!record){reply.code(404);throw new Error('NOT_FOUND');}return {...record,record_hash:canonicalHash(record),effective_status:record.kind==='proof'?engine.evidenceStatus(record):record.status};});
  app.get('/v1/search',async(req)=>({items:engine.index.search(z.string().min(1).max(1000).parse(query(req).q),limit(req))}));
  app.get('/v1/context',async(req)=>{const b=z.object({q:z.string().max(10000),max_tokens:z.coerce.number().int().min(64).max(32000).default(3000),scope:z.string().optional(),include:z.string().optional()}).strict().parse(req.query);const filters=z.array(z.string().min(1).max(2000)).max(100);return engine.context(b.q,b.max_tokens,{scope:b.scope?filters.parse(parseFilter(b.scope)):undefined,include:b.include?filters.parse(parseFilter(b.include)):undefined});});
  app.get('/v1/graph',async()=>engine.graph);
  app.get('/v1/evolutions',async(req)=>({items:engine.objects.filter(o=>o.kind==='evolution').reverse().slice(cursor(req),cursor(req)+limit(req))}));
  app.get('/v1/evolutions/:id',async(req)=>{const e=engine.objects.find(o=>o.id===id(req)&&o.kind==='evolution');if(!e)throw new Error('NOT_FOUND');return e;});
  app.get('/v1/evolutions/:id/diff',async(req)=>engine.evolutionDiff(id(req)));
  app.get('/v1/evolutions/:id/readiness',async(req)=>engine.evolutionReadiness(id(req)));
  app.get('/v1/evidence/:id/artifacts',async(req)=>{const proof=engine.objects.find(object=>object.id===id(req)&&object.kind==='proof');if(!proof)throw new Error('NOT_FOUND: evidence');const hashes=proof.artifact_hashes as string[];return {artifacts:await Promise.all(hashes.slice(0,10).map(async hash=>({hash,content:(await engine.store.readArtifact(hash)).toString('utf8')}))),truncated:hashes.length>10};});
  app.get('/v1/evidence/:id',async(req)=>{const proof=engine.objects.find(o=>o.id===id(req)&&o.kind==='proof');if(!proof)throw new Error('NOT_FOUND');return {...proof,effective_status:engine.evidenceStatus(proof),stale_reasons:engine.staleReasons(proof)};});
  app.get('/v1/activity',async(req)=>({items:engine.journal.replay(cursor(req),limit(req)),last_seq:engine.journal.lastSeq}));
  app.get('/v1/implementation-profiles',async()=>({project:engine.projectIdentity(),profiles:engine.implementationProfiles()}));
  app.post('/v1/implementation-check',async(req)=>write(req,()=>{const input=z.object({project:projectIdentitySchema,profile_id:identifier,expected_profile_hash:z.string().regex(/^sha256:[a-f0-9]{64}$/),evolution_id:identifier.optional()}).strict().parse(req.body);return engine.implementationCheck(input);}));
  app.post('/v1/rules/capture',async(req)=>write(req,()=>engine.captureRule(ruleCaptureSchema.parse(req.body))));
  app.post('/v1/scan',async(req)=>write(req,()=>engine.scan()));
  app.post('/v1/shutdown',async()=>{setTimeout(()=>void close(),100);return {stopping:true};});
  app.post('/v1/rebuild-index',async(req)=>write(req,async()=>{await engine.scan();return engine.rebuildIndex();}));
  app.post('/v1/impact',async(req)=>{const b=z.object({object_refs:z.array(z.union([z.string(),z.object({id:identifier}).passthrough()])).optional(),files:z.array(z.string()).optional(),max_depth:z.number().int().min(0).max(32).optional()}).strict().parse(req.body);return engine.analyzeImpact(b.object_refs?.map(r=>typeof r==='string'?r:r.id),b.files,b.max_depth);});
  app.post('/v1/problems',async(req)=>write(req,()=>{const b=z.object({request:z.string().min(1).max(20000)}).strict().parse(req.body);return engine.formalize(b.request);}));
  app.post('/v1/objects/propose',async(req)=>write(req,()=>{const b=z.object({object:z.unknown(),expected_revision:revision,expected_hash:z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),evolution_id:identifier.optional()}).strict().parse(req.body);if(b.expected_revision>0&&!b.expected_hash)throw new Error('EXPECTED_HASH_REQUIRED: use record_hash from the record you reviewed');return engine.upsert(validateObject(b.object),b.expected_revision,b.evolution_id,undefined,b.expected_hash);}));
  app.post('/v1/evolutions',async(req)=>write(req,()=>{const b=z.object({intent:z.string().min(1).max(10000),expected_dna_hash:z.string(),problem_ref:z.unknown().optional()}).strict().parse(req.body);return engine.beginEvolution(b.intent,b.expected_dna_hash,undefined,b.problem_ref);}));
  app.post('/v1/verify',async(req)=>write(req,()=>{const b=z.object({subject_refs:z.array(z.union([identifier,z.object({id:identifier,revision:z.number().int().positive().optional(),hash:z.string().regex(/^sha256:[a-f0-9]{64}$/).optional()}).strict()])).optional(),inputs:z.record(z.union([z.string(),z.number(),z.boolean()])).optional(),evolution_id:identifier.optional(),profile:z.enum(['model','evaluate']).optional()}).strict().parse(req.body);return engine.verify(b.subject_refs?.map(r=>typeof r==='string'?r:r.id)??[],b.inputs,b.evolution_id,b.subject_refs?.filter((ref):ref is {id:string;revision?:number;hash?:string}=>typeof ref!=='string'));}));
  app.post('/v1/evolutions/:id/verify',async(req)=>write(req,()=>{const b=z.object({subject_refs:z.array(identifier).optional(),inputs:z.record(z.union([z.string(),z.number(),z.boolean()])).optional()}).strict().parse(req.body??{});return engine.verify(b.subject_refs??[],b.inputs,id(req));}));
  app.post('/v1/evolutions/:id/finalize',async(req)=>write(req,()=>{const b=z.object({expected_revision:revision,unresolved:z.array(z.string()).optional()}).strict().parse(req.body);return engine.finalizeEvolution(id(req),b.expected_revision,b.unresolved);}));
  app.post('/v1/evolutions/:id/rollback-preview',async(req)=>engine.rollbackPreview(id(req)));
  app.get('/v1/code/diff',async(req)=>{
    const path=z.string().min(1).parse(query(req).path);
    const evolutionId=query(req).evolution_id;
    const evolution=evolutionId?engine.objects.find(o=>o.id===evolutionId&&o.kind==='evolution'):undefined;
    const events=engine.journal.replay(Math.max(0,engine.journal.lastSeq-10000),10000).filter(e=>e.type==='file.changed'&&e.payload.path===path);
    if(!events.length&&!engine.files.some(f=>f.path===path))throw new Error('NOT_FOUND: source path has no recorded snapshot');
    const base=(evolution?.extensions as {base_manifest?:{files:{path:string;hash:string}[]}}|undefined)?.base_manifest?.files.find(f=>f.path===path)?.hash;
    const beforeHash=base??events.at(-2)?.payload.artifact_hash;
    const historicalAfter=(evolution?.extensions as {result_manifest?:{files:{path:string;hash:string}[]}}|undefined)?.result_manifest;
    const afterHash=evolution?.state==='finalized'?historicalAfter?.files.find(f=>f.path===path)?.hash:events.at(-1)?.payload.artifact_hash;
    const content=async(hash:unknown)=>typeof hash==='string'?String(await engine.store.readArtifact(hash)):'';
    return {path,before:await content(beforeHash),after:await content(afterHash),before_hash:beforeHash??null,after_hash:afterHash??null,snapshot_scope:evolution?.state==='finalized'?'finalized_evolution':'latest_observation',limitations:[...(beforeHash?[]:['No earlier source snapshot exists.']),...(evolution?.state==='finalized'&&!historicalAfter?['Historical result manifest is unavailable.']:[])]};
  });
  await app.register(websocket,{options:{maxPayload:4096}});
  app.get('/v1/events',{websocket:true},(socket,req)=>{
    let after=cursor(req);let alive=true;
    const send=(event:unknown)=>{if(!alive)return;if(socket.bufferedAmount>1024*1024){socket.close(1013,'Backpressure; reconnect with cursor');return;}socket.send(JSON.stringify(event));};
    if(after>engine.journal.lastSeq){send({type:'resync_required',last_seq:engine.journal.lastSeq});after=engine.journal.lastSeq;}
    const listener=(event:{seq:number})=>{if(event.seq>after){send(event);after=event.seq;}};
    engine.on('event',listener);
    while(after<engine.journal.lastSeq){const replay=engine.journal.replay(after,500);if(!replay.length)break;for(const event of replay){send(event);after=event.seq;}}
    socket.on('close',()=>{alive=false;engine.off('event',listener);});
  });
  if(options.explorerDir&&existsSync(join(options.explorerDir,'index.html'))){await app.register(staticFiles,{root:options.explorerDir,prefix:'/'});app.setNotFoundHandler(async(req,reply)=>{if(req.url.startsWith('/v1/'))return reply.code(404).send({code:'NOT_FOUND',message:'Unknown API route',retryable:false});return reply.sendFile('index.html');});}
  else app.get('/',async(_req,reply)=>reply.type('text/html').send('<!doctype html><title>CLT engine</title><h1>CLT engine is running</h1><p>Build the Explorer with pnpm build, then restart the engine.</p>'));
  const listen=async(port=options.port??0)=>{
    const address=await app.listen({port,host:'127.0.0.1'});const url=new URL(address);
    origins=new Set([url.origin,`http://localhost:${url.port}`]);hosts=new Set([url.host,`localhost:${url.port}`]);
    const info={schema_version:'0.1',root:engine.root,pid:process.pid,address,token};
    let temporary:string|undefined;
    try {
      const path=await engine.store.safePath('.clt/.local/engine.json',true);
      temporary=await engine.store.safePath(`.clt/.local/session-${randomUUID()}.tmp`,true);
      const handle=await open(temporary,'wx',0o600);
      try{await handle.writeFile(JSON.stringify(info));await handle.sync();}finally{await handle.close();}
      await engine.store.safePath('.clt/.local/engine.json');await rename(temporary,path);return {address,token};
    } catch(error){if(temporary)await unlink(temporary).catch(()=>{});await app.close();await engine.close();throw error;}
  };
  let closing:Promise<void>|undefined;
  const close=()=>closing??=(async()=>{for(const client of app.websocketServer.clients)client.close(1001,'Engine stopping');await app.close();await unlink(join(engine.root,'.clt','.local','engine.json')).catch(()=>{});await engine.close();await shutdownKernel();})();
  return {app,listen,close,token,allowTestOrigin:(origin:string)=>{const url=new URL(origin);origins.add(origin);hosts.add(url.host);hosts.add(`${url.hostname}:${url.port||'80'}`);}};
}
