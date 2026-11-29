import { describe, it, expect } from 'vitest';
import { htmlToText } from '../src/adapters/doc-fetcher/html-to-text.js';

/**
 * M3 Step 5 — minimal HTML → text for linked docs (spec Notes, "HTML → text").
 * `htmlToText(html): string` — prefers <main>/<article>, drops
 * script/style/nav/footer/header/svg, strips tags, decodes entities, caps at
 * 20 KB, and stays linear on hostile input (ReDoS).
 */
const CAP = 20 * 1024;

describe('htmlToText', () => {
  it('prefers <main> over the surrounding page chrome', () => {
    const html =
      '<html><body><div>OUTSIDE_NOISE</div><main><h1>Rate limits</h1><p>Per-token limits apply.</p></main></body></html>';
    const text = htmlToText(html);
    expect(text).toContain('Rate limits');
    expect(text).toContain('Per-token limits apply.');
    expect(text).not.toContain('OUTSIDE_NOISE');
  });

  it('prefers <article> when there is no <main>', () => {
    const text = htmlToText('<body><p>SIDE</p><article><p>The real article.</p></article></body>');
    expect(text).toContain('The real article.');
    expect(text).not.toContain('SIDE');
  });

  it('drops script, style, nav, footer, header and svg content and all tags', () => {
    const html = `<body>
      <header>HEAD_TXT</header><nav>NAV_TXT</nav>
      <script>var SCRIPT_TXT = 1;</script><style>.x{color:red} STYLE_TXT</style>
      <svg><text>SVG_TXT</text></svg>
      <p>Keep <b>this</b> text.</p>
      <footer>FOOT_TXT</footer></body>`;
    const text = htmlToText(html);
    expect(text).toContain('Keep');
    expect(text).toContain('this');
    for (const gone of ['HEAD_TXT', 'NAV_TXT', 'SCRIPT_TXT', 'STYLE_TXT', 'SVG_TXT', 'FOOT_TXT']) {
      expect(text).not.toContain(gone);
    }
    expect(text).not.toMatch(/<\/?[a-z]/i);
  });

  it('decodes named and numeric entities', () => {
    const text = htmlToText('<p>a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39; &#x41; &nbsp;f</p>');
    expect(text).toContain('a & b <c> "d" \'e\' A');
    expect(text).not.toMatch(/&(amp|lt|gt|quot|#39|#x41);/);
  });

  it('caps the output at 20 KB', () => {
    const html = '<main><p>' + 'word '.repeat(10) + '</p><p>' + 'x'.repeat(100_000) + '</p></main>';
    const text = htmlToText(html);
    expect(text.length).toBeGreaterThan(0);
    expect(text.length).toBeLessThanOrEqual(CAP);
  });

  it.each([
    ['unclosed <script> repeated', '<script>'.repeat(120_000)],
    ['unclosed tag openers', '<a '.repeat(330_000)],
    ['deeply nested divs', '<div>'.repeat(200_000)],
    ['attribute soup', '<p ' + 'a="b" '.repeat(160_000)],
    ['many open angle brackets', '<'.repeat(1_000_000)],
    ['entity flood', '&amp'.repeat(250_000)],
    ['unclosed <main>/<style> pairs', '<main><style>'.repeat(70_000)],
  ])('finishes a ~1 MB pathological input in under 1 s (%s)', (_label, html) => {
    const started = performance.now();
    const text = htmlToText(html);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(text.length).toBeLessThanOrEqual(CAP);
  });
});
