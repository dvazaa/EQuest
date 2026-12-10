/**
 * Katalog & Registrasi Figure Koleksi 3D GLB Blind Box EQuest.
 *
 * Penting (Kompatibilitas Database MySQL `equest_db`):
 * - Seluruh 39 `figure_id` lama (#01–#39) DIPERTAHANKAN 100% agar relasi pada tabel
 *   `user_unlocked_figures` dan `blind_box_rewards` tetap aman tanpa kehilangan data koleksi pengguna.
 * - Ditambahkan 16 `figure_id` baru (#40–#55) dari aset GLB berlisensi CC-BY-4.0 yang lolos audit.
 * - 3 file GLB berlisensi `SKETCHFAB Standard` dicatat pada `WITHHELD_GLB_MODELS` dan TIDAK dipublikasikan.
 */

import glbMetaJson from './figureGlbMetadata.json'

const thumbnailModules = import.meta.glob('../assets/figure-thumbnails/*.webp', {
  eager: true,
  import: 'default',
})

const THUMBNAIL_BY_ID = Object.fromEntries(
  Object.entries(thumbnailModules).map(([modPath, assetUrl]) => {
    const fileName = modPath.split('/').pop() || ''
    const id = fileName.replace(/\.webp$/i, '')
    return [id, assetUrl]
  })
)

export const FIGURE_CATEGORIES = [
  'Designer Figures',
  'Superhero',
  'Sanrio & Fantasi',
  'Disney & Animasi',
  'Cute & Cartoon',
]

export const FIGURE_RARITY_TIERS = ['Common', 'Rare', 'Epic', 'Legendary', 'Mythic']

export const WITHHELD_GLB_MODELS = glbMetaJson.withheldModels || []

const rawFigures = Object.values(glbMetaJson.figures || {}).sort(
  (a, b) => Number(a.slotNumber || 0) - Number(b.slotNumber || 0)
)

export const FIGURE_REGISTRY = rawFigures.map((item) => ({
  id: item.id,
  slotNumber: item.slotNumber,
  isLegacyId: Boolean(item.isLegacyId),
  name: item.name,
  category: item.category,
  series: item.series,
  rarity: item.rarity || 'Common',
  desc: item.desc,
  thumbnail: THUMBNAIL_BY_ID[item.id] || '',
  modelUrl: item.modelUrl || `/models/figures/${item.id}.glb`,
  hasAnimations: Boolean(item.hasAnimations),
  animationClips: Array.isArray(item.animationClips) ? item.animationClips : [],
  defaultClip: item.defaultClip || '',
  sketchfabTitle: item.sketchfabTitle || item.name,
  creator: item.creator || 'Sketchfab Creator',
  creatorUrl: item.creatorUrl || '',
  sourceUrl: item.sourceUrl || '',
  license: item.license || 'CC-BY-4.0',
  ipStatus: item.ipStatus || 'third_party_ip',
  ipNote: item.ipNote || '',
  optimizedSizeKB: item.optimizedSizeKB || 0,
  triangleCount: item.triangleCount || 0,
}))

export const COLLECTIBLE_FIGURES = FIGURE_REGISTRY.map(
  ({
    id,
    slotNumber,
    isLegacyId,
    name,
    category,
    series,
    rarity,
    desc,
    modelUrl,
    hasAnimations,
    animationClips,
    defaultClip,
    sketchfabTitle,
    creator,
    creatorUrl,
    sourceUrl,
    license,
    ipStatus,
    ipNote,
  }) => ({
    id,
    slotNumber,
    isLegacyId,
    name,
    category,
    series,
    rarity,
    desc,
    modelUrl,
    hasAnimations,
    animationClips,
    defaultClip,
    sketchfabTitle,
    creator,
    creatorUrl,
    sourceUrl,
    license,
    ipStatus,
    ipNote,
  })
)

export const FIGURE_IMAGES_MAP = Object.fromEntries(
  FIGURE_REGISTRY.map((fig) => [fig.id, fig.thumbnail])
)
