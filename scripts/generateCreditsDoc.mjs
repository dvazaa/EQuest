import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const EQUEST_ROOT = path.resolve(__dirname, '..')
const META_PATH = path.join(EQUEST_ROOT, 'src', 'utils', 'figureGlbMetadata.json')
const OUT_MD = path.join(EQUEST_ROOT, 'CREDITS_3D_MODELS.md')

const meta = JSON.parse(fs.readFileSync(META_PATH, 'utf-8'))
const figs = Object.values(meta.figures).sort((a, b) => a.slotNumber - b.slotNumber)

const ipStatusLabel = (st) => {
  if (st === 'original_cc_by') return '✅ Lolos — CC BY 4.0 (Karya Original Kreator)'
  if (st === 'lookalike_ai') return '⚠️ CC BY 4.0 (Chibi AI Lookalike — Demo Akademik)'
  return '⚠️ CC BY 4.0 File 3D / IP Karakter Pihak Ketiga (Demo Akademik Non-Komersial)'
}

let md = `# Dokumentasi Lisensi, Sumber & Atribusi Aset Model 3D EQuest

Dokumen ini mencatat sumber resmi, nama kreator, tautan halaman Sketchfab, jenis lisensi, klip animasi bawaan, serta status pemeriksaan hak cipta karakter untuk seluruh **${meta.totalSourceGlbsAudited} file \`.glb\`** yang diaudit pada proyek **EQuest (Proyek Akhir Mata Kuliah IPPL)**.

> **Pernyataan Atribusi & Hak Cipta**:
> - Seluruh model 3D di bawah **bukan merupakan karya original EQuest**, melainkan karya para kreator di Sketchfab yang dilisensikan di bawah **Creative Commons Attribution 4.0 International (\`CC BY 4.0\`, https://creativecommons.org/licenses/by/4.0/)**.
> - Optimasi teknis dilakukan pada salinan aset di \`public/models/figures/\` (kompresi tekstur, penyederhanaan poligon statis / kompresi Draco, dan pemangkasan klip berlebih) tanpa mengubah file sumber asli.
> - Lisensi \`CC BY 4.0\` dari pengunggah hanya mencakup file/model 3D yang diunggah dan **tidak otomatis memberikan lisensi merek dagang atau hak cipta karakter waralaba milik pihak ketiga** (seperti Disney/Pixar, Marvel, DC, Sanrio, Hasbro, Nickelodeon, DreamWorks, POP MART, dll.). Aset yang memuat karakter pihak ketiga diberi penanda khusus dan hanya digunakan terbatas untuk demonstrasi akademik perkuliahan non-komersial.

---

## 1. Aset yang Ditahan / Tidak Dipublikasikan (${meta.withheldModelsCount} File — Tidak Lolos Pemeriksaan Lisensi CC)

Ketiga file sumber berikut **tidak dipublikasikan** ke dalam folder \`public/models/figures/\` maupun katalog aplikasi karena menggunakan lisensi **\`SKETCHFAB Standard\`** (bukan \`CC0\` / \`CC BY\`):

| No | File Sumber Asli | Judul Model | Kreator | URL Sketchfab | Lisensi Tercantum | Alasan Penahanan |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- |
`

meta.withheldModels.forEach((w, i) => {
  md += `| ${i + 1} | \`${w.sourceFile}\` | ${w.title} | [${w.creator}](${w.creatorUrl}) | [Sumber](${w.sourceUrl}) | \`${w.license}\` | ${w.reason} |\n`
})

md += `
---

## 2. Daftar Atribusi 55 Figur Koleksi EQuest yang Dipublikasikan (\`CC BY 4.0\`)

| Slot | \`figure_id\` | Nama Figur di EQuest | Kategori | Rarity | File \`public/models/figures/\` | Judul Asli & Kreator Sketchfab | Lisensi & Status IP | Animasi Bawaan GLB |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
`

for (const f of figs) {
  const animText = f.hasAnimations
    ? `Ya (${f.animationClips.length} klip; default: \`${f.defaultClip}\`)`
    : 'Statis (0 klip)'
  const creatorDisplay = f.creatorUrl ? `[${f.creator}](${f.creatorUrl})` : f.creator
  const titleDisplay = f.sourceUrl ? `[${f.sketchfabTitle}](${f.sourceUrl})` : f.sketchfabTitle
  md += `| #${String(f.slotNumber).padStart(2, '0')} | \`${f.id}\` | **${f.name}** | ${f.category} | \`${f.rarity}\` | \`${f.id}.glb\` (${f.optimizedSizeKB} KB) | ${titleDisplay} oleh ${creatorDisplay} | ${ipStatusLabel(f.ipStatus)} | ${animText} |\n`
}

md += `
---

## 3. Teks Atribusi Resmi Sesuai Standar \`CC BY 4.0\`

`

for (const f of figs) {
  md += `- **${f.name}** (\`${f.id}\`): Berdasarkan *"${f.sketchfabTitle}"* (${f.sourceUrl}) oleh **${f.creator}** (${f.creatorUrl || 'Sketchfab'}), dilisensikan di bawah **CC BY 4.0** (http://creativecommons.org/licenses/by/4.0/). Dioptimalkan ukuran tekstur/geometri untuk penayangan web. ${f.ipNote}\n`
}

fs.writeFileSync(OUT_MD, md, 'utf-8')
console.log('Generated CREDITS_3D_MODELS.md successfully with', figs.length, 'published entries and', meta.withheldModelsCount, 'withheld entries.')
