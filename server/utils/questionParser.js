/**
 * EQuest Question Segmentation & Post-AI Normalization Engine
 *
 * Prinsip Pemisahan Soal:
 * 1. Satu soal dapat terdiri dari banyak kalimat, beberapa paragraf cerita, data pendukung,
 *    tabel, rumus, dan kalimat instruksi/pertanyaan di akhir.
 * 2. Tanda titik (.), baris baru (\n), atau paragraf BUKAN batas soal baru.
 * 3. Subpertanyaan (a., b., c., (a), i., ii., dst.) di bawah satu nomor soal atau satu konteks
 *    wacana/data yang sama tetap digabung sebagai SATU soal utuh.
 * 4. Tabel, rumus, dan blok "Diketahui / Ditanya" tidak pernah dianggap soal terpisah.
 * 5. Pemisahan menjadi beberapa soal HANYA dilakukan apabila sumber secara eksplisit memiliki
 *    beberapa nomor soal tingkat atas yang berdiri sendiri (mis. 1., 2., 3.) atau beberapa
 *    pertanyaan mandiri yang tidak berbagi konteks cerita.
 * 6. Jika ragu apakah suatu bagian merupakan soal baru atau konteks pendukung, pertahankan
 *    dalam satu soal utuh.
 */

// Pola nomor soal tingkat atas pada awal baris: "1. ...", "2) ...", "Soal 1: ...", "Nomor 2. ..."
const TOP_LEVEL_NUMBER_LINE_RE =
  /^\s*(?:(?:soal|nomor|no\.?)\s*)?(\d{1,3})\s*(?:[\.\)\-:]|\s+(?=[A-Z0-9"'(]))\s*(.*)$/i

// Header berdiri sendiri seperti "Soal 1" atau "Nomor 2" di satu baris
const STANDALONE_QUESTION_HEADER_RE = /^\s*(?:soal|nomor|no\.?)\s*(\d{1,3})\s*[:\.\-]?\s*$/i

// Pola subpertanyaan huruf atau angka romawi kecil: "a. ...", "b) ...", "(c) ...", "i. ...", "ii) ..."
const SUB_QUESTION_LINE_RE =
  /^\s*(?:\([a-z]\)|[a-z][\.\)]|\((?:i|ii|iii|iv|v|vi)\)|(?:i|ii|iii|iv|v|vi)[\.\)])\s+.+/i

// Pola baris tabel (Markdown pipe, border ASCII, atau kolom dipisah tab / >=3 spasi ganda)
const TABLE_OR_FORMULA_LINE_RE =
  /(?:^\s*\|.+\|\s*$|^\s*[\+\-\|]{4,}\s*$|\t.+\t|\S\s{3,}\S|[=<>≤≥±×÷∑∫√^])/

// Kata kerja perintah, kata tanya, atau titik-titik isian yang menandakan kalimat instruksi/pertanyaan
const QUESTION_OR_IMPERATIVE_RE =
  /(?:\?|!|\.{3,}|_{3,}|\b(?:tentukan(?:lah)?|hitung(?:lah)?|berapa(?:kah)?|jelaskan(?:lah)?|sebutkan(?:lah)?|carilah|temukan|buktikan|uraikan|analisislah|bandingkan|tuliskan|buatlah|selesaikan(?:lah)?|nyatakan|gambarkan|lengkapilah|pilihlah|apakah|apa\s+(?:itu|yang|fungsi|kepanjangan|perbedaan|arti|dimaksud|nama|hasil)|siapa(?:kah)?|mengapa|kenapa|bagaimana(?:kah)?|kapan|di\s*mana|ke\s*mana|dari\s*mana|manakah)\b)/i

// Penanda kalimat pengantar daftar pernyataan dalam SATU soal (mis. "Perhatikan pernyataan berikut:")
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

/**
 * Memecah teks soal mentah menjadi array string soal utuh sesuai aturan ketat EQuest.
 */
export function segmentQuestionsFromText(rawQuestionText = '') {
  const cleaned = normalizeTextInput(rawQuestionText)
  if (!cleaned) return []

  const rawLines = cleaned.split('\n')

  // 1. Deteksi kandidat baris bernomor tingkat atas (1., 2., 3. / Soal 1, Soal 2)
  const candidateStarts = []
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i].trim()
    if (!line) continue
    if (SUB_QUESTION_LINE_RE.test(line)) continue
    if (/^\s*\|/.test(line)) continue // Baris tabel pipe bukan nomor soal

    const headerMatch = line.match(STANDALONE_QUESTION_HEADER_RE)
    if (headerMatch) {
      candidateStarts.push({ lineIdx: i, num: Number(headerMatch[1]) })
      continue
    }

    const numMatch = line.match(TOP_LEVEL_NUMBER_LINE_RE)
    if (numMatch) {
      // Pastikan bukan angka desimal/rupiah di awal baris seperti "19.000 adalah..."
      if (/^\d+\.\d{3}\b/.test(line)) continue
      candidateStarts.push({ lineIdx: i, num: Number(numMatch[1]) })
    }
  }

  // Validasi apakah kandidat nomor benar-benar daftar soal tingkat atas (>= 2 nomor berurutan)
  if (candidateStarts.length >= 2) {
    // Ambil urutan nomor naik yang konsisten (mis. 1, 2, 3) dan abaikan sub-nomor di tengah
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

      // Cek jebakan "Perhatikan pernyataan/tabel berikut:\n1. ...\n2. ...\nPernyataan yang benar adalah..."
      const isExamMultiQuestionHeader =
        preambleText.length > 0 && /\b(?:kerjakan|jawablah|selesaikan|soal(?:-soal)?)\b/i.test(preambleText)
      const hasSingleProblemContextPreamble = preambleText.length > 0 && !isExamMultiQuestionHeader

      const blocksWithQuestionCue = blocks.filter((b) => hasQuestionOrImperativeCue(b.raw)).length

      // Jika ada paragraf cerita/pengantar tabel sebelum nomor 1, jangan pecah kecuali seluruh blok bernomor memang soal mandiri tanpa pengantar daftar
      if (
        hasSingleProblemContextPreamble &&
        (LIST_PREAMBLE_RE.test(preambleText) || blocksWithQuestionCue < blocks.length)
      ) {
        return [cleaned]
      }

      // Hanya pisahkan menjadi beberapa soal apabila SETIAP blok bernomor memang memiliki pertanyaan/instruksi sendiri
      // (mencegah baris tabel bernomor "1  Buku  5000" / "2  Pensil  3000" ikut terpecah sebagai soal)
      if (blocksWithQuestionCue === blocks.length) {
        return blocks
          .map((b) => stripLeadingTopNumber(b.raw))
          .filter((b) => b.length > 0)
      }

      // Jika poin 1, 2, 3 hanya baris data/tabel/pernyataan tanpa pertanyaan di tiap nomor -> pertahankan sebagai 1 soal!
      return [cleaned]
    }
  }

  // 2. Cek penomoran inline satu baris penuh: "1. Apa itu SQL? 2. Apa itu Primary Key? 3. ..."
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

  // 3. Hanya ada 1 nomor di awal (mis. "1. Sebuah toko..." atau "1. Diketahui...\na...\nb...\nc...")
  //    ATAU tidak ada penomoran tingkat atas sama sekali (soal cerita multi-kalimat, SPLDV, tabel, rumus):
  //    JANGAN PECAH berdasarkan titik atau baris baru!
  if (candidateStarts.length === 1 && candidateStarts[0].lineIdx === 0) {
    const stripped = stripLeadingTopNumber(cleaned)
    return [stripped || cleaned]
  }

  // Pengecekan khusus: jika tidak bernomor, HANYA pecah apabila SELURUH baris tidak kosong (>=2 baris),
  // tidak ada tabel/rumus, tidak ada subpertanyaan (a./b./c.), dan SETIAP baris berdiri sendiri diakhiri tanda tanya '?'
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

  // Default aman sesuai prinsip EQuest: seluruh kalimat, paragraf, tabel, rumus, & sub-bagian adalah SATU SOAL UTUH
  return [cleaned]
}

function mergeTwoQuestionObjects(first, second, mergedQuestionText = null) {
  const q1 = String(first.question || '').trim()
  const q2 = String(second.question || '').trim()
  const combinedQuestion = mergedQuestionText || [q1, q2].filter(Boolean).join('\n')

  const ans1 = String(first.correctAnswer || '').trim()
  const ans2 = String(second.correctAnswer || '').trim()
  let combinedAnswer = ans2 || ans1
  if (ans1 && ans2 && ans1 !== '-' && ans2 !== '-' && ans1 !== ans2) {
    // Jika item pertama hanya kalimat konteks (tanpa pertanyaan), jawaban sejatinya ada pada item kedua
    combinedAnswer = hasQuestionOrImperativeCue(q1) ? `${ans1}; ${ans2}` : ans2
  }

  const exp1 = String(first.explanation || '').trim()
  const exp2 = String(second.explanation || '').trim()
  const combinedExplanation =
    exp1 && exp2 && exp1 !== exp2
      ? hasQuestionOrImperativeCue(q1)
        ? `${exp1}\n${exp2}`
        : exp2
      : exp2 || exp1

  const mergedTerms = []
  const seenTermNames = new Set()
  for (const t of [...(Array.isArray(first.terms) ? first.terms : []), ...(Array.isArray(second.terms) ? second.terms : [])]) {
    const key = String(t?.name || '').trim().toLowerCase()
    if (key && !seenTermNames.has(key)) {
      seenTermNames.add(key)
      mergedTerms.push(t)
    }
  }

  return {
    ...first,
    ...second,
    question: combinedQuestion,
    correctAnswer: combinedAnswer || '-',
    explanation: combinedExplanation || 'Pahami konsep dasar soal ini secara bertahap.',
    exampleCode: second.exampleCode || first.exampleCode || '',
    exampleCaption: second.exampleCaption || first.exampleCaption || '',
    terms:
      mergedTerms.length > 0
        ? mergedTerms.slice(0, 4)
        : [{ name: 'Inti Materi', desc: 'Konsep dasar yang ditanyakan pada soal.' }],
    memoryTip: second.memoryTip || first.memoryTip || '',
  }
}

/**
 * Menormalkan dan menggabungkan kembali array hasil analisis Gemini AI apabila AI
 * secara keliru memecah kalimat pendukung, tabel/rumus, atau subpertanyaan (a, b, c)
 * menjadi beberapa objek soal terpisah.
 */
export function normalizeAiAnalyzedQuestions(rawAiQuestions, originalQuestionText = '') {
  if (!Array.isArray(rawAiQuestions) || rawAiQuestions.length === 0) return []

  const cleanedItems = rawAiQuestions
    .filter((q) => q && typeof q === 'object' && String(q.question || '').trim().length > 0)
    .map((q) => ({
      ...q,
      question: normalizeTextInput(q.question),
    }))

  if (cleanedItems.length === 0) return []

  // 1. Jika teks sumber asli tersedia (teks diketik / file .txt), gunakan struktur teks sumber sebagai batas otoritatif!
  if (originalQuestionText && String(originalQuestionText).trim().length > 0) {
    const expectedSegments = segmentQuestionsFromText(originalQuestionText)

    // Jika teks sumber terbukti hanya 1 soal utuh:
    if (expectedSegments.length === 1) {
      if (cleanedItems.length === 1) {
        return [
          formatFinalQuestionRecord(
            {
              ...cleanedItems[0],
              question: expectedSegments[0],
            },
            0
          ),
        ]
      }

      let acc = cleanedItems[0]
      for (let i = 1; i < cleanedItems.length; i += 1) {
        const isSub = isSubQuestionStart(cleanedItems[i].question)
        if (isSub) {
          // Gabungkan seluruh jawaban subpertanyaan a, b, c
          const combinedAns = [acc.correctAnswer, cleanedItems[i].correctAnswer]
            .map((x) => String(x || '').trim())
            .filter((x) => x && x !== '-')
            .join(' | ')
          const combinedExp = [acc.explanation, cleanedItems[i].explanation]
            .map((x) => String(x || '').trim())
            .filter(Boolean)
            .join('\n')
          acc = {
            ...mergeTwoQuestionObjects(acc, cleanedItems[i], expectedSegments[0]),
            correctAnswer: combinedAns || cleanedItems[i].correctAnswer || acc.correctAnswer,
            explanation: combinedExp || cleanedItems[i].explanation || acc.explanation,
          }
        } else {
          acc = mergeTwoQuestionObjects(acc, cleanedItems[i], expectedSegments[0])
        }
      }
      acc.question = expectedSegments[0]
      return [formatFinalQuestionRecord(acc, 0)]
    }

    // Jika jumlah objek hasil AI sama dengan jumlah segmen sumber multi-soal, pastikan teks tiap soal tetap utuh 100%
    if (expectedSegments.length > 1 && cleanedItems.length === expectedSegments.length) {
      return cleanedItems.map((item, idx) =>
        formatFinalQuestionRecord(
          {
            ...item,
            question: expectedSegments[idx],
          },
          idx
        )
      )
    }

    // Jika teks sumber memiliki N soal bernomor terpisah tetapi AI justru menggabungkan semuanya ke dalam 1 objek -> pecah sesuai batas nomor tingkat atas!
    if (expectedSegments.length > 1 && cleanedItems.length === 1) {
      return expectedSegments.map((segText, idx) =>
        formatFinalQuestionRecord(
          {
            ...cleanedItems[0],
            question: segText,
          },
          idx
        )
      )
    }
  }

  // Jika tanpa originalQuestionText (mis. OCR gambar/PDF) AI menggabungkan beberapa nomor soal tingkat atas (1., 2., 3.) ke dalam 1 objek tunggal -> pisahkan!
  if (cleanedItems.length === 1) {
    const ocrSubSegments = segmentQuestionsFromText(cleanedItems[0].question)
    if (ocrSubSegments.length > 1) {
      return ocrSubSegments.map((segText, idx) =>
        formatFinalQuestionRecord(
          {
            ...cleanedItems[0],
            question: segText,
          },
          idx
        )
      )
    }
  }

  // 2. Untuk hasil OCR Gambar / PDF (maupun multi-soal): gabungkan kalimat konteks deklaratif
  //    yang belum punya pertanyaan ke soal berikutnya, dan gabungkan subpertanyaan (a, b, c) ke soal induknya!
  const coalesced = []
  let pendingContextBuffer = null

  for (let i = 0; i < cleanedItems.length; i += 1) {
    const item = cleanedItems[i]
    const qText = item.question

    // Kasus A: Item dimulai dengan subpertanyaan (a., b., c., (a), i., ii.) -> gabungkan ke soal sebelumnya!
    if (isSubQuestionStart(qText) && coalesced.length > 0) {
      const prev = coalesced[coalesced.length - 1]
      const mergedQ = `${prev.question}\n${qText}`
      const mergedAns = [prev.correctAnswer, item.correctAnswer]
        .map((s) => String(s || '').trim())
        .filter((s) => s && s !== '-')
        .join(' | ')
      const mergedExp = [prev.explanation, item.explanation]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .join('\n')

      coalesced[coalesced.length - 1] = {
        ...mergeTwoQuestionObjects(prev, item, mergedQ),
        correctAnswer: mergedAns || item.correctAnswer || prev.correctAnswer,
        explanation: mergedExp || item.explanation || prev.explanation,
      }
      continue
    }

    // Kasus B: Item hanya berupa kalimat cerita/data/tabel/rumus deklaratif tanpa pertanyaan/instruksi
    const isContextOnly = !hasQuestionOrImperativeCue(qText)
    if (isContextOnly) {
      pendingContextBuffer = pendingContextBuffer
        ? mergeTwoQuestionObjects(pendingContextBuffer, item)
        : item
      continue
    }

    // Kasus C: Item memiliki pertanyaan/instruksi -> tempelkan buffer konteks sebelumnya bila ada
    if (pendingContextBuffer) {
      coalesced.push(mergeTwoQuestionObjects(pendingContextBuffer, item))
      pendingContextBuffer = null
    } else {
      coalesced.push(item)
    }
  }

  // Jika masih ada sisa konteks di akhir (mis. soal melengkapi titik-titik tanpa kata tanya standar)
  if (pendingContextBuffer) {
    if (coalesced.length > 0) {
      const last = coalesced[coalesced.length - 1]
      coalesced[coalesced.length - 1] = mergeTwoQuestionObjects(last, pendingContextBuffer)
    } else {
      coalesced.push(pendingContextBuffer)
    }
  }

  return coalesced.map((q, idx) => formatFinalQuestionRecord(q, idx))
}

/**
 * Mem-parsing JSON dari respons Gemini secara aman tanpa merusak command LaTeX
 * seperti \frac, \sqrt, \times, \text, \begin, \neq, \(...\), atau \[...\] di dalam JSON string.
 */
export function parseAiJsonSafely(rawAiText = '') {
  const cleanJson = String(rawAiText || '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim()
  if (!cleanJson) return null

  // Perbaiki single-backslash LaTeX di dalam literal string JSON sebelum JSON.parse dijalankan
  let out = ''
  let inString = false
  let i = 0
  while (i < cleanJson.length) {
    const ch = cleanJson[i]
    if (!inString) {
      if (ch === '"') inString = true
      out += ch
      i += 1
      continue
    }

    if (ch === '"') {
      inString = false
      out += ch
      i += 1
      continue
    }

    if (ch === '\\') {
      const next = cleanJson[i + 1]
      if (!next) {
        out += '\\\\'
        i += 1
        continue
      }
      // Jika sudah double-backslash \\ -> salin keduanya apa adanya
      if (next === '\\') {
        out += '\\\\'
        i += 2
        continue
      }
      // Escape JSON yang sah untuk kutip, slash, unicode \uXXXX
      if (next === '"' || next === '/') {
        out += '\\' + next
        i += 2
        continue
      }
      if (next === 'u' && /^[0-9a-fA-F]{4}/.test(cleanJson.slice(i + 2, i + 6))) {
        out += cleanJson.slice(i, i + 6)
        i += 6
        continue
      }
      // Cek apakah \f, \t, \b, \n, \r sebenarnya adalah awalan command LaTeX (\frac, \times, \text, \begin, \bar, \neq, \rightarrow, dll.)
      const restAfterSlash = cleanJson.slice(i + 1)
      if (
        /^(?:frac|forall|times|text|textbf|textrm|textit|tfrac|theta|vartheta|tau|to(?![a-zA-Z])|triangle|therefore|begin|bar|beta|boxed|bullet|because|neq?(?![a-zA-Z])|nabla|notin|nu(?![a-zA-Z])|rightarrow|Rightarrow|rho|right)\b/.test(
          restAfterSlash
        )
      ) {
        out += '\\\\'
        i += 1
        continue
      }
      // \n, \r, \t biasa (bukan command LaTeX di atas) dipertahankan sebagai newline/tab JSON
      if (next === 'n' || next === 'r' || next === 't') {
        out += '\\' + next
        i += 2
        continue
      }
      // Karakter lain setelah single '\' (mis. \(, \), \[, \], \sqrt, \cdot, \leq, \geq, \pm, \div, \int, \sum, \, , \{, \}) wajib digandakan
      out += '\\\\'
      i += 1
      continue
    }

    // Jika ada raw newline literal di dalam string JSON, ubah menjadi \n agar JSON.parse tidak gagal
    if (ch === '\n') {
      out += '\\n'
      i += 1
      continue
    }
    if (ch === '\r') {
      i += 1
      continue
    }

    out += ch
    i += 1
  }

  return JSON.parse(out)
}

function formatFinalQuestionRecord(q, idx) {
  const rawTerms = Array.isArray(q.terms)
    ? q.terms
        .filter((t) => t && (t.name || t.desc))
        .map((t) => ({
          name: String(t.name || 'Konsep Kunci').trim(),
          desc: String(t.desc || 'Konsep penting untuk memahami penyelesaian soal ini.').trim(),
        }))
    : []

  const terms =
    rawTerms.length > 0
      ? rawTerms.slice(0, 4)
      : [{ name: 'Inti Materi', desc: 'Konsep dasar yang ditanyakan pada soal.' }]

  const questionStr = String(q.question || `Soal ${idx + 1}`).trim()
  const answerStr = String(q.correctAnswer || '-').trim()
  const explanationStr = String(
    q.explanation || 'Pahami konsep dasar soal ini secara bertahap.'
  ).trim()

  const rawExample = String(q.exampleCode || '').trim()
  const cleanExample =
    rawExample ||
    `Kasus serupa pada topik "${terms[0]?.name || 'materi ini'}":\nHasil utama yang perlu dipahami: ${answerStr}`

  return {
    id: idx + 1,
    question: questionStr,
    userAnswer: '',
    correctAnswer: answerStr,
    isCorrect: false,
    points: 10,
    hint:
      String(q.hint || '').trim() ||
      `Petunjuk: perhatikan konsep "${terms[0]?.name || 'inti pertanyaan'}" untuk menemukan jawabannya.`,
    explanation: explanationStr,
    exampleCode: cleanExample,
    exampleCaption:
      String(q.exampleCaption || '').trim() ||
      'Ringkasan contoh penerapan konsep agar lebih mudah dipahami.',
    terms,
    memoryTip:
      String(q.memoryTip || '').trim() ||
      `Pahami hubungan konsep "${terms[0]?.name || 'utama'}" sebelum masuk ke langkah akhirnya.`,
  }
}
