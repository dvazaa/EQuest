/**
 * EQuest Question Segmentation & Post-AI Normalization Engine (Frontend Mirror)
 *
 * Menjamin aturan pemisahan soal di frontend konsisten 100% dengan backend:
 * - Satu soal dapat terdiri dari beberapa kalimat, paragraf cerita, data angka, tabel, rumus,
 *   dan subpertanyaan (a, b, c).
 * - Tidak memecah soal berdasarkan titik (.) atau pergantian baris (\n).
 * - Hanya memisahkan soal apabila terdapat beberapa nomor soal tingkat atas yang berdiri sendiri (1., 2., 3.).
 */

const TOP_LEVEL_NUMBER_LINE_RE =
  /^\s*(?:(?:soal|nomor|no\.?)\s*)?(\d{1,3})\s*(?:[\.\)\-:]|\s+(?=[A-Z0-9"'(]))\s*(.*)$/i

const STANDALONE_QUESTION_HEADER_RE = /^\s*(?:soal|nomor|no\.?)\s*(\d{1,3})\s*[:\.\-]?\s*$/i

const SUB_QUESTION_LINE_RE =
  /^\s*(?:\([a-z]\)|[a-z][\.\)]|\((?:i|ii|iii|iv|v|vi)\)|(?:i|ii|iii|iv|v|vi)[\.\)])\s+.+/i

const TABLE_OR_FORMULA_LINE_RE =
  /(?:^\s*\|.+\|\s*$|^\s*[\+\-\|]{4,}\s*$|\t.+\t|\S\s{3,}\S|[=<>≤≥±×÷∑∫√^])/

const QUESTION_OR_IMPERATIVE_RE =
  /(?:\?|!|\.{3,}|_{3,}|\b(?:tentukan(?:lah)?|hitung(?:lah)?|berapa(?:kah)?|jelaskan(?:lah)?|sebutkan(?:lah)?|carilah|temukan|buktikan|uraikan|analisislah|bandingkan|tuliskan|buatlah|selesaikan(?:lah)?|nyatakan|gambarkan|lengkapilah|pilihlah|apakah|apa\s+(?:itu|yang|fungsi|kepanjangan|perbedaan|arti|dimaksud|nama|hasil)|siapa(?:kah)?|mengapa|kenapa|bagaimana(?:kah)?|kapan|di\s*mana|ke\s*mana|dari\s*mana|manakah)\b)/i

const LIST_PREAMBLE_RE =
  /(?:\b(?:perhatikan|diketahui|berdasarkan|amati|simak|berikut\s+ini|data\s+berikut|pernyataan\s+berikut|tabel\s+berikut|langkah(?:-langkah)?\s+berikut)\b.*[:!]?$|\:\s*$)/i

export function hasQuestionOrImperativeCue(text = '') {
  if (!text || !String(text).trim()) return false
  return QUESTION_OR_IMPERATIVE_RE.test(String(text))
}

export function isSubQuestionStart(text = '') {
  if (!text) return false
  return SUB_QUESTION_LINE_RE.test(String(text).trim())
}

function normalizeTextInput(rawText = '') {
  return String(rawText || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00A0/g, ' ')
    .trim()
}

function stripLeadingTopNumber(blockText = '') {
  const lines = String(blockText || '').split('\n')
  if (lines.length === 0) return ''
  const first = lines[0]

  if (STANDALONE_QUESTION_HEADER_RE.test(first)) {
    return lines.slice(1).join('\n').trim()
  }

  const match = first.match(TOP_LEVEL_NUMBER_LINE_RE)
  if (match && !SUB_QUESTION_LINE_RE.test(first)) {
    const restFirst = (match[2] || '').trim()
    const remaining = [restFirst, ...lines.slice(1)].filter((l, idx) => idx > 0 || l.length > 0)
    return remaining.join('\n').trim()
  }

  return blockText.trim()
}

export function segmentQuestionsFromText(rawQuestionText = '') {
  const cleaned = normalizeTextInput(rawQuestionText)
  if (!cleaned) return []

  const rawLines = cleaned.split('\n')

  const candidateStarts = []
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i].trim()
    if (!line) continue
    if (SUB_QUESTION_LINE_RE.test(line)) continue
    if (/^\s*\|/.test(line)) continue

    const headerMatch = line.match(STANDALONE_QUESTION_HEADER_RE)
    if (headerMatch) {
      candidateStarts.push({ lineIdx: i, num: Number(headerMatch[1]) })
      continue
    }

    const numMatch = line.match(TOP_LEVEL_NUMBER_LINE_RE)
    if (numMatch) {
      if (/^\d+\.\d{3}\b/.test(line)) continue
      candidateStarts.push({ lineIdx: i, num: Number(numMatch[1]) })
    }
  }

  if (candidateStarts.length >= 2) {
    const sequentialStarts = []
    for (const cand of candidateStarts) {
      if (sequentialStarts.length === 0) {
        sequentialStarts.push(cand)
      } else {
        const prev = sequentialStarts[sequentialStarts.length - 1]
        if (cand.num === prev.num + 1) {
          sequentialStarts.push(cand)
        }
      }
    }

    if (sequentialStarts.length >= 2) {
      const preambleLines = rawLines
        .slice(0, sequentialStarts[0].lineIdx)
        .map((l) => l.trim())
        .filter(Boolean)
      const preambleText = preambleLines.join('\n').trim()

      const blocks = []
      for (let s = 0; s < sequentialStarts.length; s += 1) {
        const startIdx = sequentialStarts[s].lineIdx
        const endIdx =
          s + 1 < sequentialStarts.length ? sequentialStarts[s + 1].lineIdx : rawLines.length
        const blockRaw = rawLines.slice(startIdx, endIdx).join('\n').trim()
        blocks.push({ num: sequentialStarts[s].num, raw: blockRaw })
      }

      const isExamMultiQuestionHeader =
        preambleText.length > 0 && /\b(?:kerjakan|jawablah|selesaikan|soal(?:-soal)?)\b/i.test(preambleText)
      const hasSingleProblemContextPreamble = preambleText.length > 0 && !isExamMultiQuestionHeader

      const blocksWithQuestionCue = blocks.filter((b) => hasQuestionOrImperativeCue(b.raw)).length

      if (
        hasSingleProblemContextPreamble &&
        (LIST_PREAMBLE_RE.test(preambleText) || blocksWithQuestionCue < blocks.length)
      ) {
        return [cleaned]
      }

      if (blocksWithQuestionCue === blocks.length) {
        return blocks
          .map((b) => stripLeadingTopNumber(b.raw))
          .filter((b) => b.length > 0)
      }

      return [cleaned]
    }
  }

  const nonEmptyLines = rawLines.map((l) => l.trim()).filter(Boolean)
  if (nonEmptyLines.length === 1) {
    const inlineMatches = [...cleaned.matchAll(/(?:^|\s+)(\d{1,2})[\.\)]\s+/g)]
    if (inlineMatches.length >= 2 && Number(inlineMatches[0][1]) === 1) {
      let isSequential = true
      for (let k = 1; k < inlineMatches.length; k += 1) {
        if (Number(inlineMatches[k][1]) !== Number(inlineMatches[k - 1][1]) + 1) {
          isSequential = false
          break
        }
      }
      if (isSequential) {
        const parts = []
        for (let k = 0; k < inlineMatches.length; k += 1) {
          const segStart = inlineMatches[k].index + inlineMatches[k][0].length
          const segEnd =
            k + 1 < inlineMatches.length ? inlineMatches[k + 1].index : cleaned.length
          const seg = cleaned.slice(segStart, segEnd).trim()
          if (seg) parts.push(seg)
        }
        if (parts.length >= 2 && parts.every((p) => hasQuestionOrImperativeCue(p))) {
          return parts
        }
      }
    }
  }

  if (candidateStarts.length === 1 && candidateStarts[0].lineIdx === 0) {
    const stripped = stripLeadingTopNumber(cleaned)
    return [stripped || cleaned]
  }

  const hasAnySubQuestion = nonEmptyLines.some((l) => SUB_QUESTION_LINE_RE.test(l))
  const hasAnyTableOrFormula = nonEmptyLines.some((l) => TABLE_OR_FORMULA_LINE_RE.test(l))
  const everyLineIsStandaloneInterrogative =
    nonEmptyLines.length >= 2 &&
    !hasAnySubQuestion &&
    !hasAnyTableOrFormula &&
    nonEmptyLines.every((l) => l.endsWith('?') && l.length >= 10)

  if (everyLineIsStandaloneInterrogative) {
    return nonEmptyLines
  }

  return [cleaned]
}
