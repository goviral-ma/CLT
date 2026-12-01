import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, realpathSync, lstatSync, truncateSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

export type Actor = { type: 'human' | 'agent' | 'engine' | 'import' | 'unknown'; id: string };
export interface CltEvent {
  schema_version: '0.1'; event_id: string; project_id: string; worktree_id: string;
  seq: number; timestamp: string; type: string; actor: Actor;
  correlation_id: string | null; payload: Record<string, unknown>;
}

interface JournalRecord { event: CltEvent; previous: string; checksum: string }
const checksum = (previous: string, event: CltEvent) => createHash('sha256').update(previous + JSON.stringify(event)).digest('hex');
function parseRecord(line: string, projectId: string, worktreeId: string, lineNumber: number): JournalRecord {
  try {
    const record = JSON.parse(line) as JournalRecord;
    if (!record || typeof record.previous !== 'string' || !record.event ||
        record.event.schema_version !== '0.1' || !Number.isSafeInteger(record.event.seq) || record.event.seq < 1 ||
        typeof record.event.event_id !== 'string' || !record.event.event_id ||
        record.event.project_id !== projectId || record.event.worktree_id !== worktreeId ||
        record.checksum !== checksum(record.previous, record.event)) throw new Error('invalid record');
    return record;
  } catch {
    throw new Error(`JOURNAL_CORRUPT: checksum, identity or record mismatch at line ${lineNumber}; canonical history preserved`);
  }
}

/** Repair only complete, independently valid branches whose parents precede them. */
export function repairInterleavedJournal(bytes: Buffer, projectId: string, worktreeId: string) {
  if (bytes.length && bytes.at(-1) !== 10) throw new Error('JOURNAL_CORRUPT: incomplete tail; interleaved repair requires complete records');
  const parents = new Map<string, JournalRecord>();
  const ids = new Set<string>();
  const records: JournalRecord[] = [];
  let forks = 0, previous = '', resequenced = 0;
  const children = new Set<string>();
  for (const [index, line] of bytes.toString('utf8').split('\n').entries()) {
    if (!line) continue;
    const record = parseRecord(line, projectId, worktreeId, index + 1);
    const parent = parents.get(record.previous);
    if ((record.previous !== '' && !parent) || record.event.seq !== (parent?.event.seq ?? 0) + 1 ||
        parents.has(record.checksum) || ids.has(record.event.event_id)) {
      throw new Error(`JOURNAL_CORRUPT: missing parent, invalid sequence or duplicate event at line ${index + 1}; repair refused`);
    }
    if (children.has(record.previous)) forks++;
    children.add(record.previous);
    parents.set(record.checksum, record); ids.add(record.event.event_id); records.push(record);
  }
  const lines = records.map((record, index) => {
    const event = { ...record.event, seq: index + 1 };
    if (event.seq !== record.event.seq) resequenced++;
    const repaired = { event, previous, checksum: checksum(previous, event) };
    previous = repaired.checksum;
    return JSON.stringify(repaired) + '\n';
  });
  return { bytes: forks ? Buffer.from(lines.join('')) : bytes, events: records.length, forks, resequenced };
}

/** Append-only durable log. The SQLite event index can always be discarded. */
export class EventJournal {
  readonly path: string;
  private events: CltEvent[] = [];
  private previousChecksum = '';
  readonly warnings: string[] = [];

  constructor(root: string, readonly projectId: string, readonly worktreeId: string) {
    const canonicalRoot = realpathSync(root);
    this.path = join(canonicalRoot, '.clt', 'artifacts', 'events', `${createHash('sha256').update(worktreeId).digest('hex').slice(0, 24)}.jsonl`);
    let cursor = canonicalRoot;
    for (const part of ['.clt', 'artifacts', 'events']) {
      cursor = join(cursor, part);
      if (existsSync(cursor) && lstatSync(cursor).isSymbolicLink()) throw new Error('PATH_ESCAPE: journal directory is a symlink');
      mkdirSync(cursor, { recursive: true });
    }
    if (existsSync(this.path) && lstatSync(this.path).isSymbolicLink()) throw new Error('PATH_ESCAPE: journal is a symlink');
    if (existsSync(this.path)) this.recover();
  }

  private recover() {
    const bytes = readFileSync(this.path);
    const lastNewline = bytes.lastIndexOf(10);
    const content = bytes.subarray(0, lastNewline + 1).toString('utf8');
    for (const [index, line] of content.split('\n').entries()) {
      if (!line) continue;
      const record = parseRecord(line, this.projectId, this.worktreeId, index + 1);
      if (record.previous !== this.previousChecksum || record.event.seq !== this.events.length + 1) {
        throw new Error(`JOURNAL_CORRUPT: chain or sequence mismatch at line ${index + 1}; canonical history preserved. Stop all engines and run clt repair-journal --path <project> to inspect recovery`);
      }
      this.events.push(record.event);
      this.previousChecksum = record.checksum;
    }
    if (lastNewline !== bytes.length - 1) {
      const trailing = bytes.subarray(lastNewline + 1);
      const quarantine = `${this.path}.incomplete-${randomUUID()}`;
      writeFileSync(quarantine, trailing, { flag: 'wx', mode: 0o600 });
      truncateSync(this.path, lastNewline + 1);
      this.warnings.push(`Recovered incomplete journal tail; preserved ${trailing.length} bytes at ${quarantine}`);
    }
  }

  get lastSeq() { return this.events.length; }
  append(type: string, payload: Record<string, unknown>, actor: Actor = { type: 'unknown', id: 'unknown' }, correlationId: string | null = null): CltEvent {
    const event: CltEvent = {
      schema_version: '0.1', event_id: randomUUID(), project_id: this.projectId, worktree_id: this.worktreeId,
      seq: this.lastSeq + 1, timestamp: new Date().toISOString(), type, actor: structuredClone(actor), correlation_id: correlationId, payload: structuredClone(payload),
    };
    const checksum = createHash('sha256').update(this.previousChecksum + JSON.stringify(event)).digest('hex');
    const line = JSON.stringify({ event, previous: this.previousChecksum, checksum }) + '\n';
    if (Buffer.byteLength(line) > 1024 * 1024) throw new Error('EVENT_TOO_LARGE');
    const fd = openSync(this.path, 'a', 0o600);
    try { appendFileSync(fd, line); fsyncSync(fd); } finally { closeSync(fd); }
    this.events.push(event); this.previousChecksum = checksum;
    return structuredClone(event);
  }
  replay(afterSeq = 0, limit = 500): CltEvent[] {
    if (!Number.isSafeInteger(afterSeq) || afterSeq < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new Error('INVALID_CURSOR');
    return structuredClone(this.events.slice(afterSeq, afterSeq + limit));
  }
}
