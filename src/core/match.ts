/** Text reduced to letters and digits, so editors reflowing whitespace or punctuation cannot break a match. */
export const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export const fingerprint = (reply: string) => `${reply.length}:${squash(reply).slice(-120)}`;

/** Is one of the page's user messages the one we sent? */
export const showsPrompt = (userTexts: string[], sent: string) => {
  const needle = squash(sent).slice(0, 60);
  return needle.length > 0 && userTexts.some((t) => t.includes(needle));
};
