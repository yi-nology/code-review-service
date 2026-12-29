/**
 * 轻量级 Markdown → HTML 渲染器（无第三方依赖）。
 *
 * 仅覆盖 review-service 周报实际使用的子集：标题（h1-h3）、粗体、无序/有序列表、
 * 分隔线、行内 code、代码块、表格。内容由后端自身生成，但仍对原始文本做 HTML 转义
 * 以防注入。
 *
 * 对于更复杂的 Markdown 场景，应引入 marked + DOMPurify 替换此实现。
 */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 允许出现在链接 href 中的协议白名单（相对链接无协议，另行放行）。 */
const ALLOWED_URL_SCHEMES = new Set(['http:', 'https:', 'mailto:'])

/** 解码 escapeHtml 产生的实体（供校验用；输出仍走 escapeHtml）。 */
function decodeHtmlOnce(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

/** 解码数字实体（如 &#58; / &#x3a;），用于识别实体编码绕过。 */
function decodeNumericEntities(text: string): string {
  return text.replace(/&#(x[0-9a-f]+|\d+);?/gi, (m, code: string) => {
    const n = code[0] === 'x' || code[0] === 'X' ? parseInt(code.slice(1), 16) : parseInt(code, 10)
    if (!Number.isFinite(n) || n < 0 || n > 0x10ffff) return m
    try {
      return String.fromCodePoint(n)
    } catch {
      return m
    }
  })
}

/** 去掉 ASCII 控制字符（浏览器解析 URL 时会忽略它们，可能被用来拆分协议名）。 */
function stripControlChars(text: string): string {
  let out = ''
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (code >= 0x20 && code !== 0x7f) out += ch
  }
  return out
}

/**
 * 校验并归一化链接 URL（输入是 escapeHtml 后的文本）。
 * 返回可安全写入 href 的转义 URL；危险/未知协议返回 null（调用方降级为纯文本）。
 */
function sanitizeLinkUrl(escapedUrl: string): string | null {
  // 还原成原始 URL 文本（输入只被 escapeHtml 过一次）。
  const raw = decodeHtmlOnce(escapedUrl)

  // 校验用：反复解码实体 + 去掉控制字符/空白，识别 javascript: 及各种编码变体。
  let probe = raw
  for (let i = 0; i < 3; i++) {
    const next = decodeNumericEntities(decodeHtmlOnce(probe))
    if (next === probe) break
    probe = next
  }
  probe = stripControlChars(probe).trim()
  if (probe === '') return null

  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(probe)
  if (schemeMatch) {
    if (!ALLOWED_URL_SCHEMES.has(`${schemeMatch[1].toLowerCase()}:`)) return null
  }

  // 输出用原文（只去掉首尾空白与控制字符），重新按属性上下文转义。
  const cleaned = stripControlChars(raw).trim()
  if (cleaned === '') return null
  return escapeHtml(cleaned)
}

/** 渲染行内格式（粗体 / 行内 code / 链接）。输入需已转义。 */
function renderInline(escaped: string): string {
  return escaped
    // 行内 code（优先处理，避免内容被其他规则破坏）
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    // 粗体 **text**
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    // 斜体 *text*（避免与粗体冲突，要求两侧非 *）
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>')
    // 链接 [text](url)：URL 经 scheme 白名单校验，不安全的降级为纯文本
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, text: string, url: string) => {
      const href = sanitizeLinkUrl(url)
      if (!href) return text
      return `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`
    })
}

export function renderMarkdown(src: string): string {
  if (!src) return ''
  const lines = src.replace(/\r\n/g, '\n').split('\n')
  const html: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    // 代码块 ```
    if (/^```/.test(line.trim())) {
      const code: string[] = []
      i++
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        code.push(lines[i])
        i++
      }
      i++ // 跳过结束 ```
      html.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`)
      continue
    }

    // 标题
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line)
    if (headingMatch) {
      const level = headingMatch[1].length
      html.push(`<h${level}>${renderInline(escapeHtml(headingMatch[2]))}</h${level}>`)
      i++
      continue
    }

    // 分隔线
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      html.push('<hr />')
      i++
      continue
    }

    // 表格（含分隔行 |---|）
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1])) {
      const headerCells = line.split('|').map((c) => c.trim()).filter((c) => c !== '')
      i += 2 // 跳过分隔行
      const rows: string[][] = []
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(lines[i].split('|').map((c) => c.trim()).filter((c) => c !== ''))
        i++
      }
      const thead = `<thead><tr>${headerCells.map((c) => `<th>${renderInline(escapeHtml(c))}</th>`).join('')}</tr></thead>`
      const tbody = `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${renderInline(escapeHtml(c))}</td>`).join('')}</tr>`).join('')}</tbody>`
      html.push(`<table>${thead}${tbody}</table>`)
      continue
    }

    // 无序列表
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ''))
        i++
      }
      html.push(`<ul>${items.map((it) => `<li>${renderInline(escapeHtml(it))}</li>`).join('')}</ul>`)
      continue
    }

    // 有序列表
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''))
        i++
      }
      html.push(`<ol>${items.map((it) => `<li>${renderInline(escapeHtml(it))}</li>`).join('')}</ol>`)
      continue
    }

    // 引用
    if (/^>\s+/.test(line)) {
      const quote: string[] = []
      while (i < lines.length && /^>\s+/.test(lines[i])) {
        quote.push(lines[i].replace(/^>\s+/, ''))
        i++
      }
      html.push(`<blockquote>${renderInline(escapeHtml(quote.join(' ')))}</blockquote>`)
      continue
    }

    // 空行
    if (line.trim() === '') {
      i++
      continue
    }

    // 普通段落（连续非空行合并）
    const para: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,6})\s/.test(lines[i]) &&
      !/^\s*[-*+]\s/.test(lines[i]) &&
      !/^\s*\d+\.\s/.test(lines[i]) &&
      !/^```/.test(lines[i].trim()) &&
      !/^>\s/.test(lines[i]) &&
      !/^(-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i])
    ) {
      para.push(lines[i])
      i++
    }
    html.push(`<p>${renderInline(escapeHtml(para.join(' ')))}</p>`)
  }

  return html.join('\n')
}
