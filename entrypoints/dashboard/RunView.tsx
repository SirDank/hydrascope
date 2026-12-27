import { Copy, Download, Trash2 } from 'lucide-react';
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { reportDocument, runZip } from '../../src/core/files';
import { PROVIDERS } from '../../src/providers/config';
import type { ProviderId } from '../../src/types';
import { renderMarkdown } from '../../src/ui/render';
import { api, db, latestTurns, tone, useLive } from './shared';
import { Modal } from './Modal';
import { Platform } from './Platform';
import { saveFile } from './save';
import { Strands } from './Strands';

const order = Object.keys(PROVIDERS);

/** Parsing a long report is slow, so do it only when its text changes. */
const Report = memo(({ markdown }: { markdown: string }) => (
  <div className="report" dangerouslySetInnerHTML={{ __html: renderMarkdown(markdown) }} />
));

/** The prompt's first sentence in full; the stored title is cut for chat names. The rest is under Prompt. */
const headline = (run: { title: string; prompt: string }) => {
  const line = run.prompt.trim().split('\n')[0]!;
  return (line.match(/^.{20,}?[.?!](?=\s+\p{Lu}|$)/u)?.[0] ?? line).slice(0, 280) || run.title;
};

export function RunView({ runId }: { runId: string }) {
  const run = useLive(() => db.runs.get(runId).then((r) => r ?? null), [runId]);
  const jobs = useLive(() => db.jobs.where({ runId }).toArray(), [runId]);
  const all = useLive(() => db.turns.toArray());
  const [tab, setTab] = useState<ProviderId>();
  const [followUp, setFollowUp] = useState('');
  const [research, setResearch] = useState(false);
  const [include, setInclude] = useState(true);
  const [skipped, setSkipped] = useState<ProviderId[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [alsoLocal, setAlsoLocal] = useState(false);
  const [message, setMessage] = useState('');
  const [stuck, setStuck] = useState(false);

  const tabs = useRef<HTMLDivElement>(null);
  // The line under the tabs slides to the open one.
  useLayoutEffect(() => {
    const open = tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!open) return;
    tabs.current!.style.setProperty('--x', `${open.offsetLeft}px`);
    tabs.current!.style.setProperty('--w', `${open.offsetWidth}px`);
  });

  const turns = useMemo(() => (all ?? []).filter((t) => t.runId === runId).sort((a, b) => a.n - b.n), [all, runId]);
  const latest = latestTurns(turns).sort((a, b) => order.indexOf(a.provider) - order.indexOf(b.provider));

  if (run === undefined || !jobs || !all) return null;
  if (run === null) return <p className="muted">This research was deleted.</p>;

  const withReports = latest.filter((t) => turns.some((x) => x.provider === t.provider && x.markdown));
  const current = withReports.find((t) => t.provider === tab) ?? withReports[0];
  const thread = turns.filter((t) => t.provider === current?.provider);
  const job = jobs.find((j) => j.provider === current?.provider);
  const followable = jobs
    .filter((j) => j.chatUrl && !latest.some((t) => t.jobId === j.id && ['queued', 'opening', 'sending', 'working', 'needs_user'].includes(t.state)))
    .map((j) => j.provider)
    .sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const targets = followable.filter((p) => !skipped.includes(p));
  const chatOnly = targets.filter((p) => !PROVIDERS[p].research?.length).map((p) => PROVIDERS[p].name);

  const attempt = async (action: () => Promise<void>) => {
    setMessage('');
    try {
      await action();
    } catch (e) {
      setMessage((e as Error).message);
    }
  };

  const remove = () =>
    attempt(async () => {
      setDeleting(false);
      setStuck(false);
      setMessage('Deleting chats...');
      const results = await api.deleteRun(run.id, alsoLocal);
      const failed = results.filter((r) => !r.ok);
      if (!failed.length && alsoLocal) location.hash = 'new';
      setStuck(failed.length > 0 && alsoLocal);
      setMessage(
        failed.length
          ? failed.map((r) => `${r.error?.startsWith(PROVIDERS[r.provider].name) ? '' : `${PROVIDERS[r.provider].name}: `}${r.error} ${r.urls.join(' ')}`).join('\n')
          : 'Chats deleted. Your local reports are still here.',
      );
    });

  return (
    <article className="run">
      <header>
        <h1 className={headline(run).length > 70 ? 'long' : undefined}>{headline(run)}</h1>
        <div className="actions">
          <button
            disabled={!turns.some((t) => t.state === 'done')}
            onClick={() => attempt(async () => { const zip = runZip(run, turns, jobs); saveFile(zip.name, zip.data, 'application/zip'); })}
          >
            <Download size={16} strokeWidth={1.5} />
            Download .zip
          </button>
          <button className="quiet" onClick={() => setDeleting(true)}><Trash2 size={16} strokeWidth={1.5} />Delete run</button>
        </div>
      </header>
      <details>
        <summary>Prompt</summary>
        <pre>{run.prompt}</pre>
      </details>
      {message && <p className="notice" role="status">{message}</p>}
      {stuck && (
        <div className="actions">
          <button className="danger" onClick={() => attempt(async () => { await api.forgetRun(run.id); location.hash = 'new'; })}>
            Delete local reports anyway
          </button>
          <span className="muted">Save the links above first if you still need them.</span>
        </div>
      )}
      <Strands turns={latest} history={all} />

      {!current && latest.some((t) => ['busy', 'idle'].includes(tone(t.state)) && t.state !== 'cancelled') && (
        <div className="awaiting">
          <p className="muted">Each report opens here as soon as it is finished.</p>
          {[44, 92, 86, 71, 0, 31, 89, 78].map((width, i) => <i key={i} style={{ width: `${width}%`, animationDelay: `${i * 90}ms` }} />)}
        </div>
      )}
      {current && (
        <section className="reading">
          <div
            ref={tabs}
            data-p={current.provider}
            role="tablist"
            aria-label="Reports"
            onKeyDown={(e) => {
              const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
              if (!step) return;
              const next = (withReports.indexOf(current) + step + withReports.length) % withReports.length;
              setTab(withReports[next]!.provider);
              (e.currentTarget.children[next] as HTMLElement).focus();
            }}
          >
            {withReports.map((t) => (
              <button key={t.provider} data-p={t.provider} role="tab" tabIndex={t.provider === current.provider ? 0 : -1} aria-selected={t.provider === current.provider} onClick={() => setTab(t.provider)}>
                <Platform id={t.provider} size={16} />
              </button>
            ))}
          </div>
          {thread.map((turn) => (
            <div className="turn" key={turn.id}>
              {turn.n > 0 && <p className="asked">{turn.task ?? turn.text.split('\n\n')[0]}</p>}
              {turn.markdown && (
                <>
                  <Report markdown={turn.markdown} />
                  <aside>
                    <button onClick={() => attempt(async () => { await navigator.clipboard.writeText(reportDocument(turn, job?.chatUrl)); setMessage('Copied.'); })}>
                      <Copy size={15} strokeWidth={1.5} />
                      Copy Markdown
                    </button>
                    {!!turn.sources?.length && (
                      <>
                        <h3>{turn.sources.length === 1 ? '1 source' : `${turn.sources.length} sources`}</h3>
                        <ol>
                          {turn.sources.map((source) => (
                            <li key={source.url}>
                              <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a>
                              {new URL(source.url).host !== source.title && <span>{new URL(source.url).host.replace(/^www\./, '')}</span>}
                            </li>
                          ))}
                        </ol>
                      </>
                    )}
                  </aside>
                </>
              )}
            </div>
          ))}
        </section>
      )}

      {followable.length > 0 && (
        <section className="followup">
          <h2>Ask a follow-up</h2>
          <textarea rows={3} aria-label="Follow-up" value={followUp} onChange={(e) => setFollowUp(e.target.value)} />
          <div className="choices">
            {followable.map((p) => (
              <label key={p}>
                <input type="checkbox" checked={!skipped.includes(p)} onChange={() => setSkipped(skipped.includes(p) ? skipped.filter((x) => x !== p) : [...skipped, p])} />
                <Platform id={p} size={16} />
              </label>
            ))}
          </div>
          <div className="choices">
            <label><input type="checkbox" checked={research} onChange={(e) => setResearch(e.target.checked)} />Deep research{research && chatOnly.length > 0 && ` (${chatOnly.join(', ')}: chat only)`}</label>
            <label><input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} />Add guidelines</label>
          </div>
          <button
            className="primary"
            disabled={!followUp.trim() || !targets.length}
            onClick={() => attempt(async () => { await api.followUp(run.id, followUp, targets, { research, include }); setFollowUp(''); })}
          >
            Send follow-up
          </button>
        </section>
      )}

      {deleting && (
        <Modal role="alertdialog" labelledBy="delete-title" onClose={() => setDeleting(false)}>
            <h2 id="delete-title">Delete this run?</h2>
            <p>The chats Hydrascope created are deleted from each AI site. They cannot be recovered.</p>
            <label><input type="checkbox" checked={alsoLocal} onChange={(e) => setAlsoLocal(e.target.checked)} />Also delete local reports</label>
            <p className="muted">Zips you have downloaded stay on your computer.</p>
            <div className="actions">
              <button data-autofocus onClick={() => setDeleting(false)}>Keep it</button>
              <button className="danger" onClick={remove}>Delete run</button>
            </div>
        </Modal>
      )}
    </article>
  );
}
