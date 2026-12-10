/**
 * EQuest Safe LaTeX & Structured Pedagogical Explanation Renderer
 *
 * Fitur Utama:
 * 1. Mengenali delimiter matematika inline ($...$, \(...\)) maupun display/block ($$...$$, \[...\], \begin{...}...\end{...})
 *    termasuk perbaikan delimiter timpang dari output LLM (mis. trailing '$' tunggal di akhir persamaan).
 * 2. Mendukung struktur rekursif LaTeX: pecahan bersusun (\frac, \dfrac, \tfrac), akar (\sqrt{...}, \sqrt[n]{...}),
 *    pangkat (^), indeks bawah (_), integral (\int), sigma (\sum), limit (\lim), garis atas rata-rata (\bar, \overline),
 *    sistem persamaan (\begin{cases}, \begin{aligned}), simbol Yunani, relasi, dan operator hitung.
 * 3. Memisahkan token matematika SEBELUM memproses Markdown dan melakukan HTML-escaping ketat pada seluruh teks
 *    sehingga 100% aman dari XSS tanpa merusak struktur HTML matematika, serta bebas konflik antara Markdown dan LaTeX.
 * 4. Menyediakan fallback teks bersih yang mudah dibaca apabila ditemukan ekspresi yang tidak valid.
 */

const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export function escapeHtml(str = '') {
  return String(str ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] || ch)
}

const LATEX_SYMBOL_MAP = {
  times: '×',
  div: '÷',
  cdot: '·',
  cdots: '⋯',
  ldots: '…',
  dots: '…',
  pm: '±',
  mp: '∓',
  leq: '≤',
  le: '≤',
  geq: '≥',
  ge: '≥',
  neq: '≠',
  ne: '≠',
  approx: '≈',
  equiv: '≡',
  cong: '≅',
  sim: '∼',
  propto: '∝',
  rightarrow: '→',
  to: '→',
  leftarrow: '←',
  leftrightarrow: '↔',
  Rightarrow: '⇒',
  Leftarrow: '⇐',
  Leftrightarrow: '⇔',
  iff: '⇔',
  implies: '⇒',
  infty: '∞',
  partial: '∂',
  nabla: '∇',
  forall: '∀',
  exists: '∃',
  in: '∈',
  notin: '∉',
  subset: '⊂',
  subseteq: '⊆',
  supset: '⊃',
  supseteq: '⊇',
  cup: '∪',
  cap: '∩',
  emptyset: '∅',
  varnothing: '∅',
  therefore: '∴',
  because: '∵',
  angle: '∠',
  perp: '⊥',
  parallel: '∥',
  triangle: '△',
  circ: '°',
  degree: '°',
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ε',
  varepsilon: 'ε',
  zeta: 'ζ',
  eta: 'η',
  theta: 'θ',
  vartheta: 'ϑ',
  iota: 'ι',
  kappa: 'κ',
  lambda: 'λ',
  mu: 'μ',
  nu: 'ν',
  xi: 'ξ',
  pi: 'π',
  rho: 'ρ',
  sigma: 'σ',
  tau: 'τ',
  upsilon: 'υ',
  phi: 'φ',
  varphi: 'ϕ',
  chi: 'χ',
  psi: 'ψ',
  omega: 'ω',
  Gamma: 'Γ',
  Delta: 'Δ',
  Theta: 'Θ',
  Lambda: 'Λ',
  Xi: 'Ξ',
  Pi: 'Π',
  Sigma: 'Σ',
  Upsilon: 'Υ',
  Phi: 'Φ',
  Psi: 'Ψ',
  Omega: 'Ω',
  ell: 'ℓ',
  star: '★',
  bullet: '•',
}

const BIG_OPERATOR_MAP = {
  int: '∫',
  iint: '∬',
  iiint: '∭',
  oint: '∮',
  sum: '∑',
  prod: '∏',
  lim: 'lim',
  max: 'max',
  min: 'min',
}

const UPRIGHT_FUNCTIONS = new Set([
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'arcsin',
  'arccos',
  'arctan',
  'sinh',
  'cosh',
  'tanh',
  'log',
  'ln',
  'exp',
  'det',
  'gcd',
  'lcm',
  'mod',
])

const SECTION_LABEL_RE =
  /^(konsep(?:\s+yang\s+digunakan|\s+dasar)?|informasi\s+yang\s+diketahui|diketahui(?:\s*&\s*ditanya|\s+dan\s+ditanya)?|ditanya(?:kan)?|model\s+matematika|langkah(?:-langkah)?\s+penyelesaian|penyelesaian|perhitungan|substitusi|eliminasi|kesimpulan|jawaban\s+akhir|inti\s+pembahasan)\s*:\s*(.*)$/i

/**
 * Fallback teks manusiawi jika terjadi error tak terduga saat merender LaTeX
 */
export function stripRawLatexFallback(rawText = '') {
  return String(rawText || '')
    .replace(/\\\[([\s\S]*?)\\\]/g, '\n$1\n')
    .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
    .replace(/\$\$([\s\S]*?)\$\$/g, '\n$1\n')
    .replace(/\$([^$\n]+)\$/g, '$1')
    .replace(/\\(?:d|t)?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)')
    .replace(/\\sqrt\s*\[([^\[\]]*)\]\s*\{([^{}]*)\}/g, 'akar[$1]($2)')
    .replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)')
    .replace(/\\(?:times|cdot)/g, '×')
    .replace(/\\div/g, '÷')
    .replace(/\\pm/g, '±')
    .replace(/\\leq?/g, '≤')
    .replace(/\\geq?/g, '≥')
    .replace(/\\neq?/g, '≠')
    .replace(/\\(?:rightarrow|to)/g, '→')
    .replace(/\\Rightarrow/g, '⇒')
    .replace(/\\text\s*\{([^{}]*)\}/g, '$1')
    .replace(/\$/g, '')
}

function readBracedGroup(src, startIdx) {
  let i = startIdx
  while (i < src.length && /\s/.test(src[i])) i += 1
  if (src[i] !== '{') return null

  let depth = 0
  let contentStart = i + 1
  for (let pos = i; pos < src.length; pos += 1) {
    const ch = src[pos]
    if (ch === '\\' && pos + 1 < src.length) {
      pos += 1
      continue
    }
    if (ch === '{') {
      depth += 1
    } else if (ch === '}') {
      depth -= 1
      if (depth === 0) {
        return {
          content: src.slice(contentStart, pos),
          nextIdx: pos + 1,
        }
      }
    }
  }
  // Kurung kurawal tidak tertutup sempurna -> ambil sisa string secara aman
  return {
    content: src.slice(contentStart),
    nextIdx: src.length,
  }
}

function readBracketGroup(src, startIdx) {
  let i = startIdx
  while (i < src.length && /\s/.test(src[i])) i += 1
  if (src[i] !== '[') return null

  let depth = 0
  const contentStart = i + 1
  for (let pos = i; pos < src.length; pos += 1) {
    const ch = src[pos]
    if (ch === '[') depth += 1
    else if (ch === ']') {
      depth -= 1
      if (depth === 0) {
        return {
          content: src.slice(contentStart, pos),
          nextIdx: pos + 1,
        }
      }
    }
  }
  return null
}

function readScriptAtom(src, startIdx) {
  let i = startIdx
  while (i < src.length && /\s/.test(src[i])) i += 1
  if (i >= src.length) return { html: '', nextIdx: i }

  if (src[i] === '{') {
    const grp = readBracedGroup(src, i)
    if (grp) {
      return {
        html: renderLatexSegment(grp.content),
        nextIdx: grp.nextIdx,
      }
    }
  }

  if (src[i] === '\\') {
    const cmdMatch = src.slice(i + 1).match(/^([a-zA-Z]+|.)/)
    if (cmdMatch) {
      const cmd = cmdMatch[1]
      const sym = LATEX_SYMBOL_MAP[cmd] || cmd
      return {
        html: escapeHtml(sym),
        nextIdx: i + 1 + cmd.length,
      }
    }
  }

  // Ambil angka beruntun (mis. x^12 atau a_10) atau 1 karakter tunggal (mis. x^2, x^n)
  const numMatch = src.slice(i).match(/^(-?\d+)/)
  if (numMatch && numMatch[1].length <= 4) {
    return {
      html: escapeHtml(numMatch[1]),
      nextIdx: i + numMatch[1].length,
    }
  }

  return {
    html: escapeHtml(src[i]),
    nextIdx: i + 1,
  }
}

function renderEnvironmentBlock(envName, bodyContent) {
  const rows = String(bodyContent || '')
    .split(/\\\\/)
    .map((r) => r.trim())
    .filter(Boolean)

  if (envName === 'cases') {
    const rowHtml = rows
      .map((row) => {
        const cols = row.split('&').map((c) => renderLatexSegment(c.trim()))
        return `<div class="eq-cases-row">${cols.map((c) => `<span class="eq-cases-cell">${c}</span>`).join('')}</div>`
      })
      .join('')
    return `<span class="eq-cases"><span class="eq-cases-brace">{</span><span class="eq-cases-body">${rowHtml}</span></span>`
  }

  if (envName === 'matrix' || envName === 'pmatrix' || envName === 'bmatrix' || envName === 'array') {
    let cleanBody = bodyContent
    if (envName === 'array') {
      const colSpec = readBracedGroup(cleanBody, 0)
      if (colSpec) cleanBody = cleanBody.slice(colSpec.nextIdx)
    }
    const matrixRows = String(cleanBody || '')
      .split(/\\\\/)
      .map((r) => r.trim())
      .filter(Boolean)
      .map((row) => {
        const cells = row
          .split('&')
          .map((c) => `<td class="eq-matrix-cell">${renderLatexSegment(c.trim())}</td>`)
          .join('')
        return `<tr>${cells}</tr>`
      })
      .join('')
    const leftDelim = envName === 'pmatrix' ? '(' : envName === 'bmatrix' ? '[' : ''
    const rightDelim = envName === 'pmatrix' ? ')' : envName === 'bmatrix' ? ']' : ''
    return `<span class="eq-matrix">${leftDelim ? `<span class="eq-matrix-delim">${leftDelim}</span>` : ''}<table class="eq-matrix-table"><tbody>${matrixRows}</tbody></table>${rightDelim ? `<span class="eq-matrix-delim">${rightDelim}</span>` : ''}</span>`
  }

  // Default: aligned / align / gather / split
  const alignedRows = rows
    .map((row) => {
      const cleanedRow = row.replace(/&/g, ' ')
      return `<div class="eq-aligned-row">${renderLatexSegment(cleanedRow)}</div>`
    })
    .join('')
  return `<span class="eq-aligned">${alignedRows}</span>`
}

function renderLatexSegment(src = '') {
  const s = String(src || '')
  let out = ''
  let i = 0

  while (i < s.length) {
    const ch = s[i]

    // 1. Komentar atau spasi baris baru ganda \\ dalam ekspresi
    if (ch === '\\' && s[i + 1] === '\\') {
      out += '<br class="eq-math-br" />'
      i += 2
      continue
    }

    // 2. Command LaTeX yang diawali '\'
    if (ch === '\\') {
      const escChar = s[i + 1]
      if (!escChar) {
        i += 1
        continue
      }

      // Spasi & karakter literal ber-escape: \, \; \: \! \{ \} \% \$ \& \_ \#
      if (',;:! '.includes(escChar)) {
        out += escChar === '!' ? '' : '&thinsp;'
        i += 2
        continue
      }
      if ('{}%$&_#'.includes(escChar)) {
        out += escapeHtml(escChar)
        i += 2
        continue
      }

      const cmdMatch = s.slice(i + 1).match(/^([a-zA-Z]+)/)
      if (!cmdMatch) {
        out += escapeHtml(escChar)
        i += 2
        continue
      }

      const cmd = cmdMatch[1]
      let cursor = i + 1 + cmd.length

      // \begin{env} ... \end{env}
      if (cmd === 'begin') {
        const envGrp = readBracedGroup(s, cursor)
        if (envGrp) {
          const envName = envGrp.content.trim()
          const endTag = `\\end{${envName}}`
          const endPos = s.indexOf(endTag, envGrp.nextIdx)
          if (endPos !== -1) {
            const envBody = s.slice(envGrp.nextIdx, endPos)
            out += renderEnvironmentBlock(envName, envBody)
            i = endPos + endTag.length
            continue
          }
        }
      }

      // \left dan \right
      if (cmd === 'left' || cmd === 'right') {
        while (cursor < s.length && /\s/.test(s[cursor])) cursor += 1
        if (s[cursor] === '.') {
          i = cursor + 1
          continue
        }
        if (s[cursor] === '\\' && (s[cursor + 1] === '{' || s[cursor + 1] === '}')) {
          out += `<span class="eq-delim">${escapeHtml(s[cursor + 1])}</span>`
          i = cursor + 2
          continue
        }
        if (cursor < s.length) {
          out += `<span class="eq-delim">${escapeHtml(s[cursor])}</span>`
          i = cursor + 1
          continue
        }
      }

      // Spasi eksplisit \quad, \qquad, \enspace, \hspace{...}
      if (cmd === 'quad' || cmd === 'qquad' || cmd === 'enspace') {
        out += cmd === 'qquad' ? '&emsp;&emsp;' : '&emsp;'
        i = cursor
        continue
      }
      if (cmd === 'hspace' || cmd === 'vspace') {
        const grp = readBracedGroup(s, cursor)
        i = grp ? grp.nextIdx : cursor
        out += '&nbsp;'
        continue
      }

      // Pecahan: \frac{num}{den}, \dfrac{num}{den}, \tfrac{num}{den}
      if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
        const numGrp = readBracedGroup(s, cursor)
        if (numGrp) {
          const denGrp = readBracedGroup(s, numGrp.nextIdx)
          if (denGrp) {
            out += `<span class="eq-frac" role="math"><span class="eq-frac-num">${renderLatexSegment(numGrp.content)}</span><span class="eq-frac-den">${renderLatexSegment(denGrp.content)}</span></span>`
            i = denGrp.nextIdx
            continue
          }
        }
      }

      // Akar: \sqrt{x} atau \sqrt[n]{x}
      if (cmd === 'sqrt') {
        const optIdx = readBracketGroup(s, cursor)
        const afterOpt = optIdx ? optIdx.nextIdx : cursor
        const bodyGrp = readBracedGroup(s, afterOpt)
        if (bodyGrp) {
          const idxHtml = optIdx
            ? `<sup class="eq-sqrt-idx">${renderLatexSegment(optIdx.content)}</sup>`
            : ''
          out += `<span class="eq-sqrt">${idxHtml}<span class="eq-sqrt-sym" aria-hidden="true">√</span><span class="eq-sqrt-body">${renderLatexSegment(bodyGrp.content)}</span></span>`
          i = bodyGrp.nextIdx
          continue
        } else {
          const atom = readScriptAtom(s, afterOpt)
          out += `<span class="eq-sqrt"><span class="eq-sqrt-sym" aria-hidden="true">√</span><span class="eq-sqrt-body">${atom.html}</span></span>`
          i = atom.nextIdx
          continue
        }
      }

      // Garis atas / rata-rata / vektor / topi: \bar{x}, \overline{AB}, \vec{v}, \hat{y}
      if (cmd === 'bar' || cmd === 'overline') {
        const grp = readBracedGroup(s, cursor)
        if (grp) {
          out += `<span class="eq-overline">${renderLatexSegment(grp.content)}</span>`
          i = grp.nextIdx
          continue
        }
      }
      if (cmd === 'vec' || cmd === 'overrightarrow') {
        const grp = readBracedGroup(s, cursor)
        if (grp) {
          out += `<span class="eq-vec">${renderLatexSegment(grp.content)}</span>`
          i = grp.nextIdx
          continue
        }
      }
      if (cmd === 'hat') {
        const grp = readBracedGroup(s, cursor)
        if (grp) {
          out += `<span class="eq-hat">${renderLatexSegment(grp.content)}̂</span>`
          i = grp.nextIdx
          continue
        }
      }

      // Teks & gaya font di dalam rumus: \text{...}, \textbf{...}, \mathrm{...}, \mathbf{...}, \mathit{...}, \boxed{...}
      if (
        cmd === 'text' ||
        cmd === 'textrm' ||
        cmd === 'textit' ||
        cmd === 'textbf' ||
        cmd === 'mathrm' ||
        cmd === 'mathbf' ||
        cmd === 'mathit' ||
        cmd === 'mathbb' ||
        cmd === 'mathcal' ||
        cmd === 'operatorname' ||
        cmd === 'boxed'
      ) {
        const grp = readBracedGroup(s, cursor)
        if (grp) {
          if (cmd === 'boxed') {
            out += `<span class="eq-boxed">${renderLatexSegment(grp.content)}</span>`
          } else if (cmd === 'textbf' || cmd === 'mathbf') {
            out += `<strong>${cmd === 'textbf' ? escapeHtml(grp.content) : renderLatexSegment(grp.content)}</strong>`
          } else if (cmd === 'text' || cmd === 'textrm' || cmd === 'operatorname') {
            out += `<span class="eq-text">${escapeHtml(grp.content)}</span>`
          } else {
            out += `<span class="eq-upright">${renderLatexSegment(grp.content)}</span>`
          }
          i = grp.nextIdx
          continue
        }
      }

      // Operator besar dengan batas bawah/atas: \int, \sum, \prod, \lim
      if (Object.prototype.hasOwnProperty.call(BIG_OPERATOR_MAP, cmd)) {
        const opSym = BIG_OPERATOR_MAP[cmd]
        let subHtml = ''
        let supHtml = ''
        let pos = cursor
        for (let k = 0; k < 2; k += 1) {
          while (pos < s.length && /\s/.test(s[pos])) pos += 1
          if (s[pos] === '_' && !subHtml) {
            const sub = readScriptAtom(s, pos + 1)
            subHtml = sub.html
            pos = sub.nextIdx
          } else if (s[pos] === '^' && !supHtml) {
            const sup = readScriptAtom(s, pos + 1)
            supHtml = sup.html
            pos = sup.nextIdx
          }
        }
        const isWordOp = /^[a-z]+$/i.test(opSym)
        out += `<span class="eq-bigop-wrap"><span class="${isWordOp ? 'eq-fn' : 'eq-bigop'}">${escapeHtml(opSym)}</span>${
          subHtml || supHtml
            ? `<span class="eq-limits">${supHtml ? `<sup class="eq-lim-sup">${supHtml}</sup>` : ''}${subHtml ? `<sub class="eq-lim-sub">${subHtml}</sub>` : ''}</span>`
            : ''
        }</span>`
        i = pos
        continue
      }

      // Fungsi matematika tegak (\sin, \cos, \log, \ln, dll.)
      if (UPRIGHT_FUNCTIONS.has(cmd)) {
        out += `<span class="eq-fn">${escapeHtml(cmd)}</span>`
        i = cursor
        continue
      }

      // Simbol Yunani, relasi, dan operator hitung
      if (Object.prototype.hasOwnProperty.call(LATEX_SYMBOL_MAP, cmd)) {
        const mapped = LATEX_SYMBOL_MAP[cmd]
        const isBinaryOp = '×÷·±∓≤≥≠≈≡→←↔⇒⇐⇔∈∉⊂⊆⊃⊇∪∩'.includes(mapped)
        out += isBinaryOp
          ? `<span class="eq-op">${escapeHtml(mapped)}</span>`
          : `<span class="eq-sym">${escapeHtml(mapped)}</span>`
        i = cursor
        continue
      }

      // Command tidak dikenal: tampilkan namanya dengan aman tanpa backslash mentah
      const maybeArg = readBracedGroup(s, cursor)
      if (maybeArg) {
        out += renderLatexSegment(maybeArg.content)
        i = maybeArg.nextIdx
      } else {
        out += `<span class="eq-fn">${escapeHtml(cmd)}</span>`
        i = cursor
      }
      continue
    }

    // 3. Grup kurung kurawal pengelompokan { ... }
    if (ch === '{') {
      const grp = readBracedGroup(s, i)
      if (grp) {
        out += renderLatexSegment(grp.content)
        i = grp.nextIdx
        continue
      }
    }
    if (ch === '}') {
      i += 1
      continue
    }

    // 4. Pangkat (^) dan Indeks Bawah (_)
    if (ch === '^' || ch === '_') {
      const atom = readScriptAtom(s, i + 1)
      if (ch === '^' && (atom.html === '°' || atom.html === '\\circ')) {
        out += '°'
      } else if (ch === '^') {
        out += `<sup class="eq-sup">${atom.html}</sup>`
      } else {
        out += `<sub class="eq-sub">${atom.html}</sub>`
      }
      i = atom.nextIdx
      continue
    }

    // 5. Tilde (~) sebagai non-breaking space di LaTeX
    if (ch === '~') {
      out += '&nbsp;'
      i += 1
      continue
    }

    // 6. Operator aritmetika standar (+, -, =, <, >) agar jaraknya rapi
    if ('+-=<>'.includes(ch)) {
      const displayCh = ch === '-' ? '−' : ch
      out += `<span class="eq-op">${escapeHtml(displayCh)}</span>`
      i += 1
      continue
    }

    // 7. Variabel huruf tunggal vs kata seperti "Rp"
    if (/[a-zA-Z]/.test(ch)) {
      const wordMatch = s.slice(i).match(/^[a-zA-Z]+/)
      const word = wordMatch[0]
      if (/^rp$/i.test(word)) {
        out += `<span class="eq-text">${escapeHtml(word)}</span>`
        i += word.length
        continue
      }
      if (UPRIGHT_FUNCTIONS.has(word.toLowerCase()) && word.length >= 2) {
        out += `<span class="eq-fn">${escapeHtml(word)}</span>`
        i += word.length
        continue
      }
      if (word.length === 1) {
        out += `<var class="eq-var">${escapeHtml(word)}</var>`
        i += 1
        continue
      }
      // Kata multi-huruf seperti "xy" atau "buku": jika >3 huruf, kemungkinan kata benda Indonesia di dalam $...$
      if (word.length >= 4) {
        out += `<span class="eq-text">${escapeHtml(word)}</span>`
      } else {
        out += word
          .split('')
          .map((letter) => `<var class="eq-var">${escapeHtml(letter)}</var>`)
          .join('')
      }
      i += word.length
      continue
    }

    // 8. Angka (termasuk pemisah ribuan titik/koma seperti 19.000 atau 3,14)
    if (/\d/.test(ch)) {
      const numMatch = s.slice(i).match(/^\d+(?:[.,]\d+)*/)
      const numStr = numMatch ? numMatch[0] : ch
      out += `<span class="eq-num">${escapeHtml(numStr)}</span>`
      i += numStr.length
      continue
    }

    // 9. Spasi biasa & tanda baca lainnya
    out += escapeHtml(ch)
    i += 1
  }

  return out
}

export function renderMathExpression(latexStr = '', displayMode = false) {
  const trimmed = String(latexStr || '').trim()
  if (!trimmed) return ''

  try {
    const innerHtml = renderLatexSegment(trimmed)
    return displayMode
      ? `<div class="eq-math-block" role="math">${innerHtml}</div>`
      : `<span class="eq-math-inline" role="math">${innerHtml}</span>`
  } catch (_) {
    const fallback = escapeHtml(stripRawLatexFallback(trimmed))
    return displayMode
      ? `<div class="eq-math-block">${fallback}</div>`
      : `<span class="eq-math-inline">${fallback}</span>`
  }
}

/**
 * Memperbaiki delimiter '$' yang timpang pada baris rumus (mis. "2x + 3y = 19.000$" atau "$$x + y = 5$")
 * sebelum tokenisasi agar tanda '$' mentah tidak pernah bocor ke layar pengguna.
 */
function repairMalformedDollarDelimiters(rawText = '') {
  // Pulihkan karakter kontrol yang mungkin terbentuk bila JSON pernah meng-unescape \frac, \bar, \begin, \times
  const controlRepaired = String(rawText || '')
    .replace(/\x0Crac\s*\{/g, '\\frac{')
    .replace(/\x0Cforall\b/g, '\\forall')
    .replace(/\x08egin\s*\{/g, '\\begin{')
    .replace(/\x08ar\s*\{/g, '\\bar{')
    .replace(/\x08oxed\s*\{/g, '\\boxed{')
    .replace(/\x08eta\b/g, '\\beta')
    .replace(/\times\b/g, '\\times')
    .replace(/\text\s*\{/g, '\\text{')
    .replace(/\tfrac\s*\{/g, '\\tfrac{')
    .replace(/\theta\b/g, '\\theta')

  return controlRepaired
    .split('\n')
    .map((line) => {
      let current = line
      // Kasus "$$ ... $" pada satu baris (pembuka ganda, penutup tunggal)
      current = current.replace(/\$\$([^$\n]+)\$/g, (_, expr) => `$$${expr}$$`)
      // Kasus "$ ... $$" pada satu baris (pembuka tunggal, penutup ganda)
      current = current.replace(/\$([^$\n]+)\$\$/g, (_, expr) => `$${expr}$`)

      // Hitung jumlah '$' yang tidak di-escape '\$' pada baris ini
      const unescapedPositions = []
      for (let i = 0; i < current.length; i += 1) {
        if (current[i] === '$' && current[i - 1] !== '\\') {
          unescapedPositions.push(i)
        }
      }

      if (unescapedPositions.length % 2 === 1) {
        const loneIdx = unescapedPositions[unescapedPositions.length - 1]
        // Jika '$' ganjil berada di akhir rumus/kalimat (mis. "2x + 3y = 19.000$." atau "x = 5.000$")
        const after = current.slice(loneIdx + 1)
        const before = current.slice(0, loneIdx)
        if (/^\s*[.,;:!?\)\]]*\s*$/.test(after)) {
          // Cari apakah ada ekspresi persamaan tepat sebelumnya untuk dibungkus, atau hapus '$' yatim tersebut
          const eqTailMatch = before.match(/(.*?(?:[:]\s*|\b(?:adalah|yaitu|sebesar)\s+))([0-9a-zA-Z\\][0-9a-zA-Z\s\+\-\*\/\=\.\,\^\(\)\{\}\\]*)$/)
          if (eqTailMatch && /[=+\-^\\]/.test(eqTailMatch[2]) && unescapedPositions.length === 1) {
            current = `${eqTailMatch[1]}$${eqTailMatch[2].trim()}$${after}`
          } else {
            current = `${before}${after}`
          }
        } else if (unescapedPositions.length === 1 && /^\s*\$/.test(current)) {
          // '$' pembuka di awal baris tanpa penutup -> bungkus sampai akhir baris atau hapus '$'
          const inner = current.replace(/^\s*\$/, '').trim()
          current = /[=+\-^\\]/.test(inner) ? `$${inner}$` : inner
        } else {
          // Hapus satu '$' yatim terakhir agar pasangan '$' sebelumnya tetap ter-render utuh
          current = `${before}${after}`
        }
      }
      return current
    })
    .join('\n')
}

function tokenizeMathSegments(inputText = '') {
  const repaired = repairMalformedDollarDelimiters(inputText)
  const tokens = []
  const putToken = (latex, displayMode) => {
    const id = `@@EQM_${tokens.length}@@`
    tokens.push({ id, latex, displayMode, html: renderMathExpression(latex, displayMode) })
    return id
  }

  let text = repaired

  // 1. Display math: \[ ... \]
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_, expr) => `\n${putToken(expr, true)}\n`)

  // 2. Display math: $$ ... $$
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_, expr) => `\n${putToken(expr, true)}\n`)

  // 3. Standalone LaTeX environments di luar $...$: \begin{aligned|cases|matrix|pmatrix|bmatrix|array}...\end{...}
  text = text.replace(
    /\\begin\{(aligned|align\*?|cases|matrix|pmatrix|bmatrix|array)\}([\s\S]*?)\\end\{\1\}/g,
    (full) => `\n${putToken(full, true)}\n`
  )

  // 4. Inline math: \( ... \)
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_, expr) => putToken(expr, false))

  // 5. Inline math: $ ... $ (dalam satu paragraf, bukan harga USD seperti "$100 to $200" tanpa konteks matematika)
  text = text.replace(/(?<!\\)\$([^\$\n]+?)(?<!\\)\$/g, (full, inner) => {
    const trimmed = inner.trim()
    if (!trimmed) return ''
    return putToken(trimmed, false)
  })

  // 6. Tangkap perintah LaTeX telanjang yang lupa dibungkus $...$ oleh LLM (mis. \frac{a}{b}, \sqrt{16}, \int_0^1)
  text = text.replace(
    /\\(?:d|t)?frac\s*\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}\s*\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g,
    (match) => putToken(match, false)
  )
  text = text.replace(
    /\\sqrt(?:\s*\[[^\[\]]*\])?\s*\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g,
    (match) => putToken(match, false)
  )
  text = text.replace(/\\(?:bar|overline|vec|hat|boxed)\s*\{[^{}]+\}/g, (match) =>
    putToken(match, false)
  )

  // Ganti simbol LaTeX tunggal yang berdiri di luar $...$ (mis. \times, \div, \leq, \geq, \neq, \Rightarrow)
  text = text.replace(/\\([a-zA-Z]+)\b/g, (full, cmd) => {
    if (Object.prototype.hasOwnProperty.call(LATEX_SYMBOL_MAP, cmd)) {
      return LATEX_SYMBOL_MAP[cmd]
    }
    return full
  })

  // Unescape literal \$ yang memang sengaja di-escape
  text = text.replace(/\\\$/g, '$')

  return { text, tokens }
}

function restoreMathTokens(escapedHtml, tokens, forceInline = false) {
  let result = escapedHtml
  for (const tk of tokens) {
    const replacement =
      forceInline && tk.displayMode
        ? renderMathExpression(tk.latex, false)
        : tk.html
    result = result.split(tk.id).join(replacement)
  }
  return result
}

function formatInlineMarkdownSafe(rawLine, tokens, forceInline = false) {
  // 1. Escape seluruh karakter HTML pada teks prosa terlebih dahulu (100% bebas XSS!)
  let safe = escapeHtml(rawLine)

  // 2. Inline code `...`
  safe = safe.replace(/`([^`]+)`/g, '<code class="eq-inline-code">$1</code>')

  // 3. Bold **...**
  safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong class="font-semibold text-[#0A2540]">$1</strong>')

  // 4. Italic *...* (hindari perkalian angka seperti 2 * 3)
  safe = safe.replace(/(^|[\s(])\*([^\s*][^*]*?[^\s*])\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>')
  safe = safe.replace(/(^|[\s(])\*([a-zA-Z])\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>')

  // 5. Pangkat sederhana di teks biasa yang tidak masuk $...$ (mis. cm^2, m^3, x^2)
  safe = safe.replace(/\b([a-zA-Z0-9]+)\^(-?\d{1,3})\b/g, '$1<sup class="eq-sup">$2</sup>')

  // 6. Kembalikan placeholder token matematika menjadi HTML matematika yang sudah tervalidasi
  return restoreMathTokens(safe, tokens, forceInline)
}

function isMarkdownTableSeparator(line = '') {
  return /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/.test(line)
}

function isPipeTableRow(line = '') {
  const trimmed = line.trim()
  return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.split('|').length >= 3
}

/**
 * Merender teks penjelasan AI / soal / jawaban yang memuat campuran Bahasa Indonesia,
 * struktur langkah Markdown, tabel, serta rumus LaTeX (inline & block) menjadi HTML aman.
 */
export function renderRichMathText(rawText = '', options = {}) {
  const { inline = false } = options
  if (rawText === null || rawText === undefined) return ''
  const normalizedInput = String(rawText)
    .replace(/\r\n?/g, '\n')
    .trim()
  if (!normalizedInput) return ''

  try {
    const { text, tokens } = tokenizeMathSegments(normalizedInput)

    if (inline) {
      return text
        .split('\n')
        .map((line) => formatInlineMarkdownSafe(line, tokens, true))
        .join('<br />')
    }

    const lines = text.split('\n')
    const blocks = []
    let i = 0

    while (i < lines.length) {
      const rawLine = lines[i]
      const trimmed = rawLine.trim()

      if (!trimmed) {
        i += 1
        continue
      }

      // 1. Baris yang murni berisi token Display Math (@@EQM_k@@)
      const singleTokenMatch = trimmed.match(/^@@EQM_(\d+)@@$/)
      if (singleTokenMatch) {
        const tk = tokens[Number(singleTokenMatch[1])]
        if (tk && tk.displayMode) {
          blocks.push(tk.html)
          i += 1
          continue
        }
      }

      // 2. Tabel Markdown (| Kolom 1 | Kolom 2 |)
      if (isPipeTableRow(trimmed)) {
        const tableLines = []
        while (i < lines.length && isPipeTableRow(lines[i].trim())) {
          tableLines.push(lines[i].trim())
          i += 1
        }
        if (tableLines.length >= 2) {
          const hasSep = isMarkdownTableSeparator(tableLines[1])
          const headerCells = tableLines[0]
            .slice(1, -1)
            .split('|')
            .map((c) => formatInlineMarkdownSafe(c.trim(), tokens, true))
          const bodyStart = hasSep ? 2 : 1
          const bodyRows = tableLines
            .slice(bodyStart)
            .filter((r) => !isMarkdownTableSeparator(r))
            .map((r) => {
              const cells = r
                .slice(1, -1)
                .split('|')
                .map((c) => `<td class="eq-table-td">${formatInlineMarkdownSafe(c.trim(), tokens, true)}</td>`)
                .join('')
              return `<tr>${cells}</tr>`
            })
            .join('')
          const theadHtml = `<thead><tr>${headerCells
            .map((h) => `<th class="eq-table-th">${h}</th>`)
            .join('')}</tr></thead>`
          blocks.push(
            `<div class="eq-table-wrap"><table class="eq-table">${theadHtml}<tbody>${bodyRows}</tbody></table></div>`
          )
          continue
        }
      }

      // 3. Heading Markdown (### Judul Bagian)
      const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/)
      if (headingMatch) {
        const titleClean = headingMatch[2].replace(/\*\*/g, '').trim()
        blocks.push(
          `<h4 class="eq-section-heading">${formatInlineMarkdownSafe(titleClean, tokens, true)}</h4>`
        )
        i += 1
        continue
      }

      // 4. Daftar langkah bernomor (1. ... / 2. ...)
      if (/^\d{1,2}[\.\)]\s+/.test(trimmed)) {
        const listItems = []
        while (i < lines.length && /^\s*\d{1,2}[\.\)]\s+/.test(lines[i])) {
          const itemMatch = lines[i].trim().match(/^(\d{1,2})[\.\)]\s+(.*)$/)
          const stepNum = itemMatch ? itemMatch[1] : String(listItems.length + 1)
          let itemContent = itemMatch ? itemMatch[2] : lines[i].trim()
          i += 1
          // Gabungkan baris lanjutan yang menjorok atau merupakan rumus dari langkah tersebut
          while (
            i < lines.length &&
            lines[i].trim() &&
            !/^\s*\d{1,2}[\.\)]\s+/.test(lines[i]) &&
            !/^\s*[-*•]\s+/.test(lines[i]) &&
            !/^(#{1,4})\s+/.test(lines[i].trim()) &&
            !SECTION_LABEL_RE.test(lines[i].trim().replace(/\*\*/g, ''))
          ) {
            const nextTrim = lines[i].trim()
            if (/^@@EQM_\d+@@$/.test(nextTrim) || /^\s{2,}/.test(lines[i]) || /^[a-z][\.\)]\s+/i.test(nextTrim)) {
              itemContent += `\n${nextTrim}`
              i += 1
            } else {
              break
            }
          }
          const renderedLines = itemContent
            .split('\n')
            .map((ln) => {
              const tkM = ln.trim().match(/^@@EQM_(\d+)@@$/)
              if (tkM && tokens[Number(tkM[1])]?.displayMode) {
                return tokens[Number(tkM[1])].html
              }
              return `<span>${formatInlineMarkdownSafe(ln, tokens, false)}</span>`
            })
            .join('<br />')

          listItems.push(
            `<li class="eq-step-item"><span class="eq-step-num">${escapeHtml(stepNum)}</span><div class="eq-step-body">${renderedLines}</div></li>`
          )
        }
        blocks.push(`<ol class="eq-step-list">${listItems.join('')}</ol>`)
        continue
      }

      // 5. Daftar poin bullet (- ..., * ..., • ...)
      if (/^[-*•]\s+/.test(trimmed)) {
        const bullets = []
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          const bulletBody = lines[i].trim().replace(/^[-*•]\s+/, '')
          bullets.push(
            `<li class="eq-bullet-item">${formatInlineMarkdownSafe(bulletBody, tokens, false)}</li>`
          )
          i += 1
        }
        blocks.push(`<ul class="eq-bullet-list">${bullets.join('')}</ul>`)
        continue
      }

      // 6. Baris berlabel struktur pedagogis (mis. "Konsep:", "Diketahui:", "Langkah Penyelesaian:", "Kesimpulan:")
      const plainUnbolded = trimmed.replace(/^\*\*([^*]+)\*\*/, '$1')
      const sectionMatch = plainUnbolded.match(SECTION_LABEL_RE)
      if (sectionMatch) {
        const labelTitle = sectionMatch[1].trim()
        const restBody = sectionMatch[2].trim()
        if (restBody) {
          blocks.push(
            `<div class="eq-section-row"><span class="eq-section-badge">${escapeHtml(labelTitle)}</span><p class="eq-paragraph">${formatInlineMarkdownSafe(restBody, tokens, false)}</p></div>`
          )
        } else {
          blocks.push(`<h4 class="eq-section-heading">${escapeHtml(labelTitle)}</h4>`)
        }
        i += 1
        continue
      }

      // 7. Paragraf biasa (pertahankan pergantian baris di dalam paragraf yang sama)
      const paraLines = []
      while (i < lines.length) {
        const cur = lines[i].trim()
        if (!cur) break
        if (
          /^@@EQM_\d+@@$/.test(cur) &&
          tokens[Number(cur.match(/^@@EQM_(\d+)@@$/)[1])]?.displayMode
        ) {
          break
        }
        if (
          isPipeTableRow(cur) ||
          /^(#{1,4})\s+/.test(cur) ||
          /^\d{1,2}[\.\)]\s+/.test(cur) ||
          /^[-*•]\s+/.test(cur) ||
          SECTION_LABEL_RE.test(cur.replace(/^\*\*([^*]+)\*\*/, '$1'))
        ) {
          break
        }
        paraLines.push(formatInlineMarkdownSafe(cur, tokens, false))
        i += 1
      }
      if (paraLines.length > 0) {
        blocks.push(`<p class="eq-paragraph">${paraLines.join('<br />')}</p>`)
      }
    }

    return blocks.join('')
  } catch (_) {
    return `<p class="eq-paragraph">${escapeHtml(stripRawLatexFallback(rawText)).replace(/\n/g, '<br />')}</p>`
  }
}

/**
 * Memeriksa apakah HTML hasil render masih menyisakan delimiter LaTeX mentah yang bocor
 * (digunakan pada automated regression testing Bagian C.1).
 */
export function hasUnrenderedLatexArtifacts(renderedHtml = '') {
  const visibleText = String(renderedHtml || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-zA-Z0-9#]+;/g, ' ')

  return (
    /\$\$/.test(visibleText) ||
    /\\\[|\\\]|\\\(|\\\)/.test(visibleText) ||
    /\\(?:d|t)?frac\b|\\sqrt\b|\\times\b|\\cdot\b|\\div\b|\\leq?\b|\\geq?\b|\\neq?\b|\\int\b|\\sum\b|\\begin\{/.test(
      visibleText
    ) ||
    /\$[^$\s][^$]*\$/.test(visibleText) ||
    /[0-9a-zA-Z\)\]]\$\s*(?:[.,;:!?]|$)/.test(visibleText)
  )
}
