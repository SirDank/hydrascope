import type { Mode } from '../types';

export const DEFAULT_GUIDELINES = `Guidelines:
- Do not ask clarifying questions. State your assumptions and proceed.
- Search the web where you can. Prefer recent, primary sources, and give a link and date for each important claim.
- Check key claims against a second independent source, and say where sources disagree.
- Separate facts from your own judgment, and say what you could not confirm. Never invent sources, numbers or quotes.
- Start with a short answer, then the details. Use Markdown with clear headings, and tables for comparisons.
- Write the whole answer in your reply, not in a separate file, canvas or artifact.`;

export const DEFAULT_RESEARCH_ADDITION =
  'Compare the realistic options against what matters for this task, including cost, limits, risks and upkeep. End with a recommendation, what would change it, and the open questions.';

/** Earlier defaults. Saved settings that still hold one move to the current text. */
export const OLD_GUIDELINES = `Guidelines: Do not ask clarifying questions; state your assumptions and proceed.
Prefer current, primary sources and give a link for each important claim.
Separate facts from your own inferences, and say what you could not confirm.
Answer in Markdown with headings.`;
export const OLD_RESEARCH_ADDITION = 'Compare the realistic options, note risks and unknowns, and end with a recommendation.';

export const AUTO_ANSWER = 'Proceed with your best judgment.';

export function buildPrompt(
  task: string,
  /** `title` names a new chat. Sites title a chat from its first message, so the name also opens the prompt. */
  opts: { guidelines: string; researchAddition: string; mode: Mode; include: boolean; title?: string },
): string {
  const text = task.trim();
  const { title } = opts;
  const parts = [!title ? text : text.startsWith(title) ? `Hydrascope: ${text}` : `Hydrascope: ${title}\n\n${text}`];
  if (opts.include) {
    if (opts.guidelines.trim()) parts.push(opts.guidelines.trim());
    if (opts.mode === 'research' && opts.researchAddition.trim()) parts.push(opts.researchAddition.trim());
  }
  if (title) parts.push(`Name this chat "Hydrascope: ${title.replaceAll('"', "'")}". Leave that name out of your answer.`);
  return parts.join('\n\n');
}
