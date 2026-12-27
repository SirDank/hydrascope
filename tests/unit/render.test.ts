// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../../src/ui/render';

describe('renderMarkdown', () => {
  it('renders structure and strips anything active or remote', () => {
    const html = renderMarkdown(
      '# T\n\n<script>alert(1)</script><img src="https://t/p.gif" onerror="x()">\n\n![a](https://t/q.gif) [bad](javascript:alert(1)) [good](https://e.org)\n\n<iframe src="https://e"></iframe>',
    );
    expect(html).toContain('<h1>T</h1>');
    expect(html).not.toMatch(/script|<img|iframe|javascript:|onerror/i);
    expect(html).toContain('rel="noopener noreferrer"');
  });
});
