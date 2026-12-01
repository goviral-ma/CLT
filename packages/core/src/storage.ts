import { createHash, randomUUID } from 'node:crypto';
import { access, link, lstat, mkdir, open, readFile, readdir, realpath, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { canonicalHash, createConfig, createDna, parseYaml, stringifyYaml, validateConfig, validateDna, validateObject, type CltObject, type Config, type Dna } from '@clt/spec';

export class StorageError extends Error {
  constructor(readonly code: string, message: string, readonly details: Record<string, unknown> = {}) { super(message); this.name = 'StorageError'; }
}
export interface ExpectedRevision { expectedRevision?: number; expectedHash?: string }
export interface ObjectMutation { object: CltObject; expected: ExpectedRevision }
const directories: Record<string, string> = { entity: 'entities', axiom: 'axioms', law: 'laws', state: 'states', transformation: 'transformations', objective: 'objectives', knowledge: 'knowledge', problem: 'problems', proof: 'proofs', decision: 'decisions', evolution: 'evolution', binding: 'bindings' };
const fileId = (id: string) => encodeURIComponent(id).replace(/\./g, '%2E');

/** YAML is authoritative; all mutations are atomic and revision checked. */
export class ProjectStore {
  readonly root: string;
  private serial: Promise<unknown> = Promise.resolve();
  constructor(root: string) { this.root = resolve(root); }

  async safePath(path: string, createParent = false): Promise<string> {
    const canonicalRoot = await realpath(this.root);
    const absolute = resolve(this.root, path);
    const rel = relative(this.root, absolute);
    if (rel === '..' || rel.startsWith('..' + sep) || resolve(absolute) === this.root) throw new StorageError('PATH_ESCAPE', 'Path must be inside the project');
    let cursor = canonicalRoot;
    const parts = rel.split(sep);
    for (let i = 0; i < parts.length; i++) {
      cursor = join(cursor, parts[i]!);
      let stat = await lstat(cursor).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
      if (stat?.isSymbolicLink()) throw new StorageError('PATH_ESCAPE', 'Symlink paths are not authorized', { path: rel });
      if (!stat && createParent && i < parts.length - 1) { await mkdir(cursor, { recursive: false }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; }); stat = await lstat(cursor); if (stat.isSymbolicLink()) throw new StorageError('PATH_ESCAPE', 'Symlink paths are not authorized'); }
      if (stat && i < parts.length - 1 && !stat.isDirectory()) throw new StorageError('INVALID_PATH', 'Parent is not a directory');
    }
    return join(canonicalRoot, rel);
  }

  private async atomic(path: string, bytes: string | Buffer, exclusive = false) {
    const absolute = await this.safePath(path, true);
    if (exclusive) {
      const temporary = absolute + '.tmp-' + randomUUID();
      const handle = await open(temporary, 'wx', 0o600);
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      try { await link(temporary, absolute); } finally { await unlink(temporary).catch(() => {}); }
    } else {
      const temporary = absolute + '.tmp-' + randomUUID();
      const handle = await open(temporary, 'wx', 0o600);
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      await this.safePath(path);
      await rename(temporary, absolute);
    }
    const directory = await open(dirname(absolute), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  }

  private mutate<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.serial.then(async () => {
      const lockPath = await this.safePath('.clt/.local/mutation.lock', true);
      let handle;
      for (let attempt = 0; attempt < 100; attempt++) {
        try { handle = await open(lockPath, 'wx', 0o600); break; }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          const lock = await readFile(lockPath, 'utf8').then(text => JSON.parse(text) as { pid: number }).catch(() => null);
          if (lock && Number.isInteger(lock.pid)) { try { process.kill(lock.pid, 0); } catch (killError) { if ((killError as NodeJS.ErrnoException).code === 'ESRCH') { await unlink(lockPath).catch(() => {}); continue; } } }
          if (attempt === 99) throw new StorageError('PROJECT_BUSY', 'Another project mutation holds the lock');
          await new Promise(resolve => setTimeout(resolve, 25));
        }
      }
      if (!handle) throw new StorageError('PROJECT_BUSY', 'Could not acquire mutation lock');
      await handle.writeFile(JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }));
      try { return await operation(); }
      finally { await handle.close(); await unlink(lockPath).catch(() => {}); }
    });
    this.serial = run.catch(() => {});
    return run;
  }

  async initialize(identity: Partial<Dna['identity']> = {}): Promise<Dna> {
    await mkdir(this.root, { recursive: true });
    const dnaPath = await this.safePath('.clt/dna.yaml', true);
    if (await access(dnaPath).then(() => true).catch(() => false)) { const dna = await this.readDna(); await this.readConfig(); return dna; }
    return this.mutate(async () => {
      if (await access(dnaPath).then(() => true).catch(() => false)) return this.readDna();
      const configPath = await this.safePath('.clt/config.yaml', true);
      const hasConfig = await access(configPath).then(() => true).catch(() => false);
      const previousConfig = hasConfig ? await this.readConfig() : undefined;
      const projectId = identity.project_id ?? previousConfig?.project_id ?? randomUUID();
      const dna = validateDna({ ...createDna(projectId, identity.name ?? basename(this.root), identity.purpose ?? ''), identity: { ...createDna(projectId, identity.name ?? basename(this.root)).identity, ...identity } });
      if (!hasConfig) await this.atomic('.clt/config.yaml', stringifyYaml(createConfig(projectId)), true);
      else { const config = await this.readConfig(); if (config.project_id !== projectId) throw new StorageError('PROJECT_ID_MISMATCH', 'Existing configuration belongs to a different project'); }
      for (const dir of Object.values(directories)) await mkdir(await this.safePath(`.clt/${dir}/.keep`, true).then(dirname), { recursive: true });
      const ignorePath = await this.safePath('.clt/.gitignore', true);
      if (!(await access(ignorePath).then(() => true).catch(() => false))) await this.atomic('.clt/.gitignore', '.local/\n', true);
      await this.atomic('.clt/dna.yaml', stringifyYaml(dna), true);
      return dna;
    });
  }

  async readDna(): Promise<Dna> { return validateDna(parseYaml(await readFile(await this.safePath('.clt/dna.yaml'), 'utf8'))); }
  async readConfig(): Promise<Config> { return validateConfig(parseYaml(await readFile(await this.safePath('.clt/config.yaml'), 'utf8'))); }

  private async records(): Promise<Array<{ object: CltObject; path: string; bytes: string }>> {
    const found: Array<{ object: CltObject; path: string; bytes: string }> = [];
    const seen = new Set<string>();
    for (const dir of Object.values(directories)) {
      const absolute = await this.safePath(`.clt/${dir}/.keep`).then(dirname);
      const entries = await readdir(absolute, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return []; throw error; });
      for (const entry of entries) {
        if (!/\.ya?ml$/.test(entry.name)) continue;
        if (!entry.isFile() || entry.isSymbolicLink()) throw new StorageError('PATH_ESCAPE', 'Canonical record must be a regular YAML file');
        const path = `.clt/${dir}/${entry.name}`;
        const bytes = await readFile(await this.safePath(path), 'utf8');
        const object = validateObject(parseYaml(bytes));
        if (object.kind === 'evolution' && object.state === 'finalized') {
          const archived = await readFile(await this.safePath(`.clt/artifacts/revisions/${fileId(object.id)}/${object.revision}.yaml`), 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
          if (archived !== null && canonicalHash(parseYaml(archived)) !== canonicalHash(object)) throw new StorageError('IMMUTABLE_REVISION_CONFLICT', `Finalized evolution ${object.id} was modified externally`);
        }
        if (directories[object.kind] !== dir) throw new StorageError('KIND_PATH_MISMATCH', `Record ${object.id} is in the wrong directory`);
        if (seen.has(object.id)) throw new StorageError('DUPLICATE_ID', `Duplicate canonical object ID: ${object.id}`);
        seen.add(object.id); found.push({ object, path, bytes });
      }
    }
    return found.sort((a, b) => a.object.id.localeCompare(b.object.id));
  }
  async listObjects(): Promise<CltObject[]> { return (await this.records()).map(record => record.object); }
  async historicalObjects(): Promise<CltObject[]> {
    const path=await this.safePath('.clt/artifacts/revisions/.keep').then(dirname);
    const result:CltObject[]=[];
    for(const entry of await readdir(path,{withFileTypes:true}).catch(()=>[])) {
      if(!entry.isDirectory()||entry.isSymbolicLink())throw new StorageError('PATH_ESCAPE','Revision archive must contain regular directories');
      for(const version of await readdir(await this.safePath(`.clt/artifacts/revisions/${entry.name}/.keep`).then(dirname))) {
        if(!/^\d+\.yaml$/.test(version))continue;
        const object=validateObject(parseYaml(await readFile(await this.safePath(`.clt/artifacts/revisions/${entry.name}/${version}`),'utf8')));
        result.push(object);if(result.length>100000)throw new StorageError('HISTORY_BUDGET','History exceeds 100000 records');
      }
    }
    return result;
  }
  async getObject(id: string, revision?: number): Promise<CltObject | undefined> {
    if (revision !== undefined) {
      const path = await this.safePath(`.clt/artifacts/revisions/${fileId(id)}/${revision}.yaml`);
      const bytes = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
      if (bytes !== null) return validateObject(parseYaml(bytes));
    }
    const current = (await this.records()).find(record => record.object.id === id)?.object;
    return revision === undefined || current?.revision === revision ? current : undefined;
  }
  private compare(current: { revision: number } | undefined, expected: ExpectedRevision) {
    if (current && expected.expectedRevision === undefined && expected.expectedHash === undefined) throw new StorageError('EXPECTED_REVISION_REQUIRED', 'Updating an existing object requires an expected revision or hash');
    if (expected.expectedRevision !== undefined && expected.expectedRevision !== (current?.revision ?? 0)) throw new StorageError('REVISION_CONFLICT', 'Canonical revision changed; reload before writing', { expected: expected.expectedRevision, actual: current?.revision ?? 0 });
    if (expected.expectedHash !== undefined && (!current || canonicalHash(current) !== expected.expectedHash)) throw new StorageError('REVISION_CONFLICT', 'Canonical hash changed; reload before writing');
  }
  private async archive(object: CltObject) {
    const path = `.clt/artifacts/revisions/${fileId(object.id)}/${object.revision}.yaml`;
    const absolute = await this.safePath(path, true);
    const existing = await readFile(absolute, 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
    if (existing !== null) { if (canonicalHash(parseYaml(existing)) !== canonicalHash(object)) throw new StorageError('IMMUTABLE_REVISION_CONFLICT', `Revision ${object.id}@${object.revision} already has different content`); }
    else await this.atomic(path, stringifyYaml(object), true);
  }

  async upsertObject(value: unknown, expected: ExpectedRevision = {}): Promise<CltObject> {
    const object = validateObject(value);
    await this.applyBatch([{object,expected}]);
    return object;
  }

  /** A durable write-ahead manifest makes multi-file writes recoverable, not filesystem-atomic. */
  async applyBatch(mutations:ObjectMutation[],dnaChange?:{dna:Dna;expected:ExpectedRevision}):Promise<void> {
    await this.mutate(async()=>{
      const records=await this.records();const ids=new Set<string>();
      const writes:{path:string;before_hash:string|null;after_hash:string;artifact_hash:string}[]=[];
      const stage=async(path:string,bytes:string,expectedBytes?:string,mustBeAbsent=false)=>{
        const before=await readFile(await this.safePath(path,true)).catch((e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return null;throw e;});
        if(mustBeAbsent&&before!==null)throw new StorageError('PATH_COLLISION','A different canonical record already occupies this filename');
        if(expectedBytes!==undefined&&before?.toString('utf8')!==expectedBytes)throw new StorageError('REVISION_CONFLICT','A canonical file changed while preparing the transaction');
        const artifact=await this.putArtifact(bytes);
        writes.push({path,before_hash:before?'sha256:'+createHash('sha256').update(before).digest('hex'):null,after_hash:artifact.hash,artifact_hash:artifact.hash});
      };
      const stageArchive=async(object:CltObject)=>{
        const path=`.clt/artifacts/revisions/${fileId(object.id)}/${object.revision}.yaml`;
        const existing=await readFile(await this.safePath(path,true),'utf8').catch((e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return null;throw e;});
        if(existing!==null){if(canonicalHash(parseYaml(existing))!==canonicalHash(object))throw new StorageError('IMMUTABLE_REVISION_CONFLICT','An immutable revision already has different content');}
        else await stage(path,stringifyYaml(object));
      };
      for(const mutation of mutations){
        const object=validateObject(mutation.object);if(ids.has(object.id))throw new StorageError('DUPLICATE_ID','Batch contains duplicate mutations');ids.add(object.id);
        const existing=records.find(r=>r.object.id===object.id);const current=existing?.object;this.compare(current,mutation.expected);
        if(current?.kind==='evolution'&&current.state==='finalized')throw new StorageError('IMMUTABLE_EVOLUTION','Finalized evolution records cannot be modified');
        if(current&&current.kind!==object.kind)throw new StorageError('KIND_IMMUTABLE','An object kind cannot change');
        if(!current&&(await this.listRevisions(object.id)).length)throw new StorageError('RETIRED_ID','Historical ID cannot restart');
        if(object.revision!==(current?.revision??0)+1)throw new StorageError('INVALID_REVISION','Batch revisions must increment by one');
        if(current)await stageArchive(current);await stageArchive(object);
        await stage(existing?.path??`.clt/${directories[object.kind]}/${fileId(object.id)}.yaml`,stringifyYaml(object),existing?.bytes,!existing);
      }
      if(dnaChange){const dna=validateDna(dnaChange.dna),dnaBytes=await readFile(await this.safePath('.clt/dna.yaml'),'utf8'),current=validateDna(parseYaml(dnaBytes));this.compare(current,dnaChange.expected);if(dna.identity.project_id!==current.identity.project_id)throw new StorageError('PROJECT_ID_IMMUTABLE','Project identity cannot change');if(dna.revision!==current.revision+1)throw new StorageError('INVALID_REVISION','DNA revision must increment by one');await this.putArtifact(stringifyYaml(current));await stage('.clt/dna.yaml',stringifyYaml(dna),dnaBytes);}
      const transactionId=randomUUID();const manifest={schema_version:'0.1',id:transactionId,created_at:new Date().toISOString(),writes};
      await this.atomic(`.clt/artifacts/transactions/${transactionId}.json`,JSON.stringify(manifest),true);
      await this.completeTransaction(manifest);
    });
  }
  private async completeTransaction(manifest:{id:string;writes:{path:string;before_hash:string|null;after_hash:string;artifact_hash:string}[]}) {
    // Preflight every path before continuing a partially applied transaction.
    for(const write of manifest.writes){
      if(!/^\.clt\/(dna\.yaml|(?:entities|axioms|laws|states|transformations|objectives|knowledge|problems|proofs|decisions|evolution|bindings)\/[^/]+\.yaml|artifacts\/revisions\/[^/]+\/[1-9]\d*\.yaml)$/.test(write.path))throw new StorageError('INVALID_TRANSACTION','Transaction path is outside canonical records');
      const current=await readFile(await this.safePath(write.path,true)).catch((e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return null;throw e;});
      const hash=current?'sha256:'+createHash('sha256').update(current).digest('hex'):null;
      if(hash!==write.before_hash&&hash!==write.after_hash)throw new StorageError('TRANSACTION_CONFLICT','A human edit conflicts with a pending transaction; all versions are preserved',{transaction:manifest.id,path:write.path});
      await this.readArtifact(write.artifact_hash);
    }
    for(const write of manifest.writes){
      const current=await readFile(await this.safePath(write.path,true)).catch((e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return null;throw e;});
      const hash=current?'sha256:'+createHash('sha256').update(current).digest('hex'):null;
      if(hash===write.after_hash)continue;
      if(hash!==write.before_hash)throw new StorageError('TRANSACTION_CONFLICT','Record changed while applying transaction',{transaction:manifest.id,path:write.path});
      const bytes=await this.readArtifact(write.artifact_hash);if('sha256:'+createHash('sha256').update(bytes).digest('hex')!==write.after_hash)throw new StorageError('INVALID_TRANSACTION','Artifact hash mismatch');
      await this.atomic(write.path,bytes);
    }
    await this.atomic(`.clt/artifacts/transactions/${manifest.id}.complete`,JSON.stringify({completed_at:new Date().toISOString()}),true);
  }
  async recoverTransactions():Promise<number> {
    return this.mutate(async()=>{
      const path=await this.safePath('.clt/artifacts/transactions/.keep',true).then(dirname);let count=0;
      const entries=await readdir(path);
      for(const entry of entries.filter(e=>/^[a-f0-9-]{36}\.json$/.test(e))){
        const id=entry.slice(0,-5);if(entries.includes(`${id}.complete`))continue;
        const bytes=await readFile(await this.safePath(`.clt/artifacts/transactions/${entry}`),'utf8');if(bytes.length>2*1024*1024)throw new StorageError('INVALID_TRANSACTION','Manifest exceeds budget');
        const value=JSON.parse(bytes) as {id:string;writes:{path:string;before_hash:string|null;after_hash:string;artifact_hash:string}[]};
        if(value.id!==id||!Array.isArray(value.writes)||value.writes.length>1000)throw new StorageError('INVALID_TRANSACTION','Invalid transaction manifest');
        await this.completeTransaction(value);count++;
      }return count;
    });
  }

  async writeDna(value: unknown, expected: ExpectedRevision = {}): Promise<Dna> {
    const dna=validateDna(value);
    await this.applyBatch([],{dna,expected});
    return dna;
  }

  async removeObject(id: string, expected: ExpectedRevision & { actor?: { type: string; id: string } }): Promise<void> {
    await this.mutate(async () => {
      const existing = (await this.records()).find(record => record.object.id === id);
      if (!existing) throw new StorageError('NOT_FOUND', `Object ${id} does not exist`);
      this.compare(existing.object, expected);
      if (existing.object.kind === 'evolution' && existing.object.state === 'finalized') throw new StorageError('IMMUTABLE_EVOLUTION', 'Finalized evolution records cannot be deleted');
      await this.archive(existing.object);
      await this.atomic(`.clt/artifacts/tombstones/${fileId(id)}/${existing.object.revision + 1}.json`, JSON.stringify({ id, revision: existing.object.revision + 1, before_hash: canonicalHash(existing.object), actor: expected.actor ?? { type: 'unknown', id: 'unknown' }, timestamp: new Date().toISOString() }), true);
      if (await readFile(await this.safePath(existing.path), 'utf8') !== existing.bytes) throw new StorageError('REVISION_CONFLICT', 'Record changed during deletion');
      await unlink(await this.safePath(existing.path));
    });
  }

  async listRevisions(id: string): Promise<number[]> {
    const path = await this.safePath(`.clt/artifacts/revisions/${fileId(id)}/.keep`).then(dirname);
    return (await readdir(path).catch(() => [])).filter(name => /^\d+\.yaml$/.test(name)).map(name => Number(name.split('.')[0])).sort((a, b) => a - b);
  }
  async putArtifact(bytes: string | Buffer): Promise<{ hash: string; path: string }> {
    const digest = createHash('sha256').update(bytes).digest('hex');
    const path = `.clt/artifacts/blobs/${digest.slice(0, 2)}/${digest}`;
    const absolute = await this.safePath(path, true);
    try { await this.atomic(path, bytes, true); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; const current = await readFile(absolute); if (createHash('sha256').update(current).digest('hex') !== digest) throw new StorageError('ARTIFACT_CORRUPT', 'Content-addressed artifact checksum mismatch'); }
    return { hash: 'sha256:' + digest, path };
  }
  async readArtifact(hash: string): Promise<Buffer> {
    if (!/^sha256:[a-f0-9]{64}$/.test(hash)) throw new StorageError('INVALID_HASH', 'Expected a SHA-256 artifact hash');
    const digest = hash.slice(7);
    const bytes = await readFile(await this.safePath(`.clt/artifacts/blobs/${digest.slice(0, 2)}/${digest}`));
    if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new StorageError('ARTIFACT_CORRUPT', 'Artifact checksum mismatch');
    return bytes;
  }
}
