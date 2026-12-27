/**
 * ChatGPT shows code in an editor that keeps only the lines near the screen in the page. The full text is
 * on the editor object, which only a script in the page itself can reach, so it is copied to an attribute.
 */
const READ = 'hydrascope:read-code';
export const FULL_CODE = 'data-hydrascope-code';

interface Editor {
  state: { doc: { toString(): string } };
}
type Part = { view?: Editor; root?: { view?: Editor } } | undefined;

/** Runs in the page itself. */
export function shareCode(): void {
  document.addEventListener(READ, () => {
    for (const content of document.querySelectorAll('.cm-content')) {
      // The same lookup as CodeMirror's own `findFromDOM`, in its older and newer form.
      const { cmView, cmTile } = content as unknown as { cmView?: Part; cmTile?: Part };
      const view = cmView?.view ?? cmView?.root?.view ?? cmTile?.view ?? cmTile?.root?.view;
      if (view) content.closest('.cm-editor')?.parentElement?.setAttribute(FULL_CODE, view.state.doc.toString());
    }
  });
}

/** Ask the page to write out its code. It answers before this returns. */
export const readCode = () => document.dispatchEvent(new Event(READ));
