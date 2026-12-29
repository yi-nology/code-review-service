import test from 'node:test'
import assert from 'node:assert/strict'
import { renderMarkdown } from '../src/utils/markdown.ts'

// 安全的 http/https/mailto/相对链接必须保留 <a>，并带 noopener noreferrer。
function assertAnchor(html: string, href: string) {
  assert.ok(
    html.includes(`<a href="${href}" target="_blank" rel="noopener noreferrer">`),
    `expected anchor with href=${href}, got: ${html}`,
  )
}

// 危险/未知协议必须降级为纯文本，不产出 <a>，也不把危险协议写进 href。
function assertNotLink(html: string) {
  assert.ok(!html.includes('<a '), `unsafe URL must not become a link, got: ${html}`)
  assert.ok(!/href=/i.test(html), `unsafe URL must not emit href, got: ${html}`)
}

test('renderMarkdown: javascript: link is neutralized (plain text)', () => {
  const html = renderMarkdown("[点击查看](javascript:location.href='//evil.example')")
  assertNotLink(html)
  assert.ok(html.includes('点击查看'), html)
})

test('renderMarkdown: javascript: link with mixed case is neutralized', () => {
  assertNotLink(renderMarkdown('[x](JaVaScRiPt:alert(1))'))
})

test('renderMarkdown: javascript: link with leading whitespace is neutralized', () => {
  assertNotLink(renderMarkdown('[x]( javascript:alert(1))'))
})

test('renderMarkdown: javascript: link with embedded control char is neutralized', () => {
  assertNotLink(renderMarkdown('[x](java\tscript:alert(1))'))
})

test('renderMarkdown: data: link is neutralized', () => {
  assertNotLink(renderMarkdown('[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)'))
})

test('renderMarkdown: vbscript: link is neutralized', () => {
  assertNotLink(renderMarkdown('[x](vbscript:msgbox(1))'))
})

test('renderMarkdown: unknown scheme is neutralized', () => {
  assertNotLink(renderMarkdown('[x](file:///etc/passwd)'))
})

test('renderMarkdown: entity-encoded javascript: scheme is neutralized', () => {
  assertNotLink(renderMarkdown('[x](javascript&#58;alert(1))'))
  assertNotLink(renderMarkdown('[x](javascript&#x3a;alert(1))'))
  assertNotLink(renderMarkdown('[x](&#106;avascript:alert(1))'))
})

test('renderMarkdown: https link is preserved with safe rel', () => {
  assertAnchor(
    renderMarkdown('[docs](https://example.com/path?a=1&b=2)'),
    'https://example.com/path?a=1&amp;b=2',
  )
})

test('renderMarkdown: http link is preserved', () => {
  assertAnchor(renderMarkdown('[x](HTTP://example.com/a)'), 'HTTP://example.com/a')
})

test('renderMarkdown: mailto link is preserved', () => {
  assertAnchor(renderMarkdown('[mail](mailto:a@example.com)'), 'mailto:a@example.com')
})

test('renderMarkdown: relative link is preserved', () => {
  assertAnchor(renderMarkdown('[doc](/docs/readme)'), '/docs/readme')
})
