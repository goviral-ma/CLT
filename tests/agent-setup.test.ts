import {afterEach,describe,expect,it} from 'vitest';
import {mkdtemp,mkdir,readFile,writeFile,rm,symlink,stat,readdir,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {parse as parseToml} from '@iarna/toml';
import {parse as parseJsonc} from 'jsonc-parser';
import {AgentSetupManager,type AgentProject,type AgentClientId} from '../packages/agent-setup/src/index.js';
const roots:string[]=[];
afterEach(async()=>{for(const root of roots.splice(0))await rm(root,{recursive:true,force:true});});
async function fixture(platform:NodeJS.Platform='darwin'){
  const root=await realpath(await mkdtemp(join(tmpdir(),'clt-agents-')));roots.push(root);const home=join(root,'home'),projectPath=join(root,'project');await mkdir(home);await mkdir(projectPath);
  const data=join(home,'CLT data');const manager=new AgentSetupManager({home,platform,cltDataDir:data,server:{command:join(root,'runtime','node'),argsPrefix:[join(root,'runtime','cli.js')]}});
  const project:AgentProject={id:'project-one',name:'Project one',path:projectPath};return {root,home,data,manager,project};
}
async function configFile(home:string,client:AgentClientId,text:string){const parts=client==='codex'?['.codex','config.toml']:client==='cursor'?['.cursor','mcp.json']:['Library','Application Support','Claude','claude_desktop_config.json'];const path=join(home,...parts);await mkdir(join(home,...parts.slice(0,-1)),{recursive:true});await writeFile(path,text);return path;}

describe('reviewed agent configuration adapters',()=>{
  it('does not infer installation from an available setup target and leaves VS Code automatic setup unsupported',async()=>{
    const {manager,project}=await fixture();const statuses=await manager.getStatuses(project);expect(statuses).toHaveLength(4);expect(statuses.filter(s=>s.id!=='vscode').every(s=>s.supported&&!s.detected&&!s.configured)).toBe(true);expect(statuses.find(s=>s.id==='vscode')?.supported).toBe(false);await expect(manager.preview(project,'vscode')).rejects.toThrow('MANUAL_SETUP_REQUIRED');
  });
  it('previews without writes, preserves Codex TOML comments and foreign servers, and restores a private byte-exact backup',async()=>{
    const {home,data,manager,project}=await fixture();const original='# user comment\nmodel = "selected-model"\n\n[mcp_servers.foreign]\ncommand = "foreign-tool" # keep this\nargs = ["--literal", "$HOME"]\n\n[profiles.work]\nmodel = "another-model"\n';const path=await configFile(home,'codex',original);
    const preview=await manager.preview(project,'codex');expect(preview.before).toBeNull();expect(await readFile(path,'utf8')).toBe(original);await expect(stat(data)).rejects.toThrow();expect(preview.after.args.slice(-3)).toEqual(['mcp','--path',project.path]);
    const applied=await manager.apply(project,'codex',preview.previewHash);expect(applied.applied).toBe(true);expect(applied.configured).toBe(true);expect(applied.canUndo).toBe(true);const next=await readFile(path,'utf8');expect(next.startsWith(original)).toBe(true);const parsed=parseToml(next);expect((parsed.mcp_servers as any).foreign.command).toBe('foreign-tool');expect((parsed.mcp_servers as any)[preview.serverKey]).toEqual(preview.after);expect((await stat(applied.backupPath!)).mode&0o777).toBe(0o600);
    expect((await manager.undo(project,'codex')).undone).toBe(true);expect(await readFile(path,'utf8')).toBe(original);expect((await manager.getStatuses(project)).find(s=>s.id==='codex')?.canUndo).toBe(false);
  });
  it('preserves JSONC comments, trailing commas, unrelated preferences and secret values without exposing them in previews',async()=>{
    const {home,manager,project}=await fixture();const original='// personal preferences\n{\n  "preferences": { "apiKey": "secret-to-preserve" },\n  "mcpServers": {\n    "foreign": {"command":"foreign","env":{"TOKEN":"do-not-return"}},\n  },\n}\n';const path=await configFile(home,'cursor',original);
    const preview=await manager.preview(project,'cursor');expect(JSON.stringify(preview)).not.toContain('secret-to-preserve');expect(JSON.stringify(preview)).not.toContain('do-not-return');await manager.apply(project,'cursor',preview.previewHash);const next=await readFile(path,'utf8');expect(next).toContain('// personal preferences');expect(parseJsonc(next).preferences.apiKey).toBe('secret-to-preserve');expect(parseJsonc(next).mcpServers.foreign.env.TOKEN).toBe('do-not-return');expect(parseJsonc(next).mcpServers[preview.serverKey]).toEqual(preview.after);await manager.undo(project,'cursor');expect(await readFile(path,'utf8')).toBe(original);
  });
  it('creates Claude Desktop config only after approval and undo removes only its unchanged newly-created file',async()=>{
    const {manager,project}=await fixture();const preview=await manager.preview(project,'claude-desktop');await expect(readFile(preview.configPath)).rejects.toThrow();await manager.apply(project,'claude-desktop',preview.previewHash);expect(JSON.parse(await readFile(preview.configPath,'utf8')).mcpServers[preview.serverKey]).toEqual(preview.after);await manager.undo(project,'claude-desktop');await expect(readFile(preview.configPath)).rejects.toThrow();
  });
  it('recovers a dead-process lock but refuses an active configuration writer',async()=>{
    const {data,manager,project}=await fixture();const preview=await manager.preview(project,'cursor');const directory=join(data,'agent-setup','locks');await mkdir(directory,{recursive:true});const lock=join(directory,createHash('sha256').update(preview.configPath).digest('hex')+'.lock');await writeFile(lock,JSON.stringify({pid:2147483647}));expect((await manager.apply(project,'cursor',preview.previewHash)).applied).toBe(true);await writeFile(lock,JSON.stringify({pid:process.pid}));await expect(manager.undo(project,'cursor')).rejects.toThrow('CONFIG_BUSY');await rm(lock);await manager.undo(project,'cursor');
  });
  it('binds approval to exact bytes and preserves edits made after preview or after application',async()=>{
    const {home,manager,project}=await fixture();const path=await configFile(home,'cursor','{"mcpServers":{}}\n');const preview=await manager.preview(project,'cursor');await writeFile(path,'{"mcpServers":{}}  \n');await expect(manager.apply(project,'cursor',preview.previewHash)).rejects.toThrow('PREVIEW_CHANGED');expect(await readFile(path,'utf8')).toBe('{"mcpServers":{}}  \n');const fresh=await manager.preview(project,'cursor');await manager.apply(project,'cursor',fresh.previewHash);const edited=(await readFile(path,'utf8'))+'// user saved later\n';await writeFile(path,edited);await expect(manager.undo(project,'cursor')).rejects.toThrow('UNDO_CONFLICT');expect(await readFile(path,'utf8')).toBe(edited);expect((await manager.getStatuses(project)).find(s=>s.id==='cursor')?.canUndo).toBe(false);
  });
  it('rejects symlink configuration parents, backup directories and malicious existing receipts without following them',async()=>{
    const {root,home,data,manager,project}=await fixture();const outside=join(root,'outside');await mkdir(outside);await symlink(outside,join(home,'.cursor'));await expect(manager.preview(project,'cursor')).rejects.toThrow('SETUP_SYMLINK');expect((await manager.getStatuses(project)).find(s=>s.id==='cursor')?.supported).toBe(false);
    await configFile(home,'codex','model = "safe"\n');await mkdir(join(data,'agent-setup'),{recursive:true});await symlink(outside,join(data,'agent-setup','backups'));const preview=await manager.preview(project,'codex');await expect(manager.apply(project,'codex',preview.previewHash)).rejects.toThrow('BACKUP_SYMLINK');expect(await readFile(join(home,'.codex/config.toml'),'utf8')).toBe('model = "safe"\n');expect(await readdir(outside)).toEqual([]);
  });
  it('rejects duplicate JSON keys, malformed TOML and oversized files without quoting their secrets',async()=>{
    const {home,manager,project}=await fixture();await configFile(home,'cursor','{"mcpServers":{},"mcpServers":{"other":{"token":"hidden"}}}');await expect(manager.preview(project,'cursor')).rejects.toThrow('INVALID_CONFIG');await configFile(home,'codex','secret = "sensitive-value"\nmalformed = [');let message='';try{await manager.preview(project,'codex');}catch(error){message=(error as Error).message;}expect(message).toContain('INVALID_CONFIG');expect(message).not.toContain('sensitive-value');await configFile(home,'cursor',' '.repeat(2*1024*1024+1));await expect(manager.preview(project,'cursor')).rejects.toThrow('CONFIG_BUDGET');
  });
  it('updates only an owned Codex managed table, rejects unmanaged collisions, and isolates two project keys',async()=>{
    const {home,manager,project}=await fixture();const preview=await manager.preview(project,'codex');await configFile(home,'codex',`[mcp_servers.${preview.serverKey}]\ncommand = "someone-else"\n`);await expect(manager.preview(project,'codex')).rejects.toThrow('CONFIG_ENTRY_CONFLICT');await writeFile(preview.configPath,'# maintain this\n');const clean=await manager.preview(project,'codex');await manager.apply(project,'codex',clean.previewHash);const secondProject={...project,id:'project-two'};const other=await manager.preview(secondProject,'codex');expect(other.serverKey).not.toBe(clean.serverKey);await manager.apply(secondProject,'codex',other.previewHash);const text=await readFile(clean.configPath,'utf8');expect((parseToml(text).mcp_servers as any)[clean.serverKey]).toEqual(clean.after);expect((parseToml(text).mcp_servers as any)[other.serverKey]).toEqual(other.after);await expect(manager.undo(project,'codex')).rejects.toThrow('UNDO_CONFLICT');
    const changed=new AgentSetupManager({home,platform:'darwin',cltDataDir:join(home,'CLT data'),server:{command:join(home,'new-node'),argsPrefix:[join(home,'new-cli.js')]}});const revised=await changed.preview(project,'codex');await changed.apply(project,'codex',revised.previewHash);expect((parseToml(await readFile(clean.configPath,'utf8')).mcp_servers as any)[other.serverKey]).toEqual(other.after);
  });
});
