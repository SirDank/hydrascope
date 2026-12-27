import { strToU8, zipSync } from 'fflate';
import type { Job, Run, Turn } from '../types';

export function slug(text: string, max = 48): string {
  const s = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .slice(0, max)
    .replace(/^-+|-+$/g, '');
  return s || 'research';
}

export function titleFrom(prompt: string): string {
  const line = prompt.trim().split('\n')[0] ?? '';
  return line.length > 70 ? `${line.slice(0, 67).trimEnd()}...` : line || 'Untitled research';
}

export function isoDate(at: number): string {
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function runFolder(run: Pick<Run, 'id' | 'title' | 'createdAt'>): string {
  // The id keeps two same-named runs from overwriting each other.
  return `${isoDate(run.createdAt)}-${slug(run.title)}-${run.id.slice(0, 4)}`;
}

export function reportName(provider: string, n: number): string {
  return n === 0 ? `${provider}.md` : `${provider}-followup-${n}.md`;
}

const yaml = (v: string) => JSON.stringify(v);

export function reportDocument(turn: Turn, chatUrl: string | undefined): string {
  const head = [
    '---',
    `provider: ${turn.provider}`,
    `model: ${yaml(turn.model ?? 'unknown')}`,
    `effort: ${yaml(turn.effort ?? 'unknown')}`,
    `mode: ${turn.mode}`,
    `date: ${new Date(turn.finishedAt ?? turn.updatedAt).toISOString()}`,
    `chat: ${yaml(chatUrl ?? '')}`,
    '---',
  ].join('\n');
  const sources = turn.sources?.length
    ? `\n\n## Sources\n\n${turn.sources.map((s) => `- [${s.title.replace(/[[\]]/g, '')}](<${s.url.replace(/[<>\s]/g, encodeURIComponent)}>)`).join('\n')}`
    : '';
  return `${head}\n\n${(turn.markdown ?? '').trim()}${sources}\n`;
}

/** Every finished answer of one run, plus its prompt, as one zip. */
export function runZip(run: Run, turns: Turn[], jobs: Job[]): { name: string; data: Uint8Array<ArrayBuffer> } {
  const files: Record<string, Uint8Array> = { 'prompt.md': strToU8(`${run.prompt}\n`) };
  for (const turn of turns) {
    if (turn.state !== 'done') continue;
    const chatUrl = jobs.find((j) => j.id === turn.jobId)?.chatUrl;
    files[reportName(turn.provider, turn.n)] = strToU8(reportDocument(turn, chatUrl));
  }
  return { name: `${runFolder(run)}.zip`, data: zipSync(files) as Uint8Array<ArrayBuffer> };
}
