import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import draco3d from 'draco3dgltf'
import { MeshoptSimplifier } from 'meshoptimizer'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import {
  dedup,
  draco,
  metalRough,
  prune,
  resample,
  simplify,
  unweld,
  weld,
} from '@gltf-transform/functions'
import { FIGURE_GLB_MANIFEST, WITHHELD_GLB_MODELS } from './figureGlbManifest.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const EQUEST_ROOT = path.resolve(__dirname, '..')
const SOURCE_GLB_DIR = path.resolve(EQUEST_ROOT, '..')
const OUT_MODELS_DIR = path.join(EQUEST_ROOT, 'public', 'models', 'figures')
const OUT_DRACO_DIR = path.join(EQUEST_ROOT, 'public', 'draco')
const OUT_METADATA_JSON = path.join(EQUEST_ROOT, 'src', 'utils', 'figureGlbMetadata.json')

function parseAuthorField(rawAuthor = '') {
  const str = String(rawAuthor || '').trim()
  const match = str.match(/^(.*?)\s*\((https?:\/\/[^)]+)\)\s*$/)
  if (match) {
    return {
      creator: match[1].trim() || 'Unknown Creator',
      creatorUrl: match[2].trim(),
    }
  }
  return {
    creator: str || 'Unknown Creator',
    creatorUrl: '',
  }
}

function countDocumentTriangles(doc) {
  let tris = 0
  let meshes = 0
  let hasVertexColors = false
  for (const mesh of doc.getRoot().listMeshes()) {
    meshes += 1
    for (const prim of mesh.listPrimitives()) {
      if (prim.getAttribute('COLOR_0')) {
        hasVertexColors = true
      }
      const indices = prim.getIndices()
      const pos = prim.getAttribute('POSITION')
      if (indices) {
        tris += Math.floor(indices.getCount() / 3)
      } else if (pos) {
        tris += Math.floor(pos.getCount() / 3)
      }
    }
  }
  return { tris, meshes, hasVertexColors }
}

function getClipDurationSec(anim) {
  let maxSec = 0
  for (const sampler of anim.listSamplers()) {
    const input = sampler.getInput()
    if (!input) continue
    const maxArr = input.getMax([])
    if (Array.isArray(maxArr) && typeof maxArr[0] === 'number' && Number.isFinite(maxArr[0])) {
      maxSec = Math.max(maxSec, maxArr[0])
    } else if (input.getCount() > 0) {
      const lastVal = input.getScalar(input.getCount() - 1)
      if (Number.isFinite(lastVal)) maxSec = Math.max(maxSec, lastVal)
    }
  }
  return Number(maxSec.toFixed(3))
}

async function compressDocumentTextures(doc) {
  const textures = doc.getRoot().listTextures()
  // Identify textures referenced by materials with BLEND / MASK alpha or opacity
  const alphaRequiredTextures = new Set()
  for (const mat of doc.getRoot().listMaterials()) {
    if (mat.getAlphaMode() !== 'OPAQUE') {
      const baseTex = mat.getBaseColorTexture()
      if (baseTex) alphaRequiredTextures.add(baseTex)
    }
  }

  for (const tex of textures) {
    const imgBytes = tex.getImage()
    if (!imgBytes || imgBytes.byteLength === 0) continue
    const mime = tex.getMimeType() || 'image/png'
    try {
      const pipeline = sharp(Buffer.from(imgBytes))
      const meta = await pipeline.metadata()
      const w = meta.width || 0
      const h = meta.height || 0
      const needsResize = w > 1024 || h > 1024
      const isLarge = imgBytes.byteLength > 260 * 1024

      if (!needsResize && !isLarge) continue

      const stats = await sharp(Buffer.from(imgBytes)).stats()
      const mustKeepAlpha = alphaRequiredTextures.has(tex) || (meta.hasAlpha && !stats.isOpaque)

      let resized = sharp(Buffer.from(imgBytes))
      if (needsResize) {
        resized = resized.resize(1024, 1024, {
          fit: 'inside',
          withoutEnlargement: true,
        })
      }

      let outBuf
      let outMime
      if (mustKeepAlpha) {
        outBuf = await resized.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer()
        outMime = 'image/png'
      } else {
        outBuf = await resized.jpeg({ quality: 84, mozjpeg: true }).toBuffer()
        outMime = 'image/jpeg'
      }

      if (outBuf.byteLength < imgBytes.byteLength || needsResize) {
        tex.setImage(new Uint8Array(outBuf))
        tex.setMimeType(outMime)
      }
    } catch (err) {
      console.warn(`  [warn] Texture compress skipped (${mime}): ${err.message}`)
    }
  }
}

async function copyLocalDracoDecoders() {
  fs.mkdirSync(OUT_DRACO_DIR, { recursive: true })
  const srcDracoDir = path.join(
    EQUEST_ROOT,
    'node_modules',
    'three',
    'examples',
    'jsm',
    'libs',
    'draco',
    'gltf'
  )
  for (const file of ['draco_decoder.js', 'draco_decoder.wasm', 'draco_wasm_wrapper.js']) {
    const src = path.join(srcDracoDir, file)
    const dst = path.join(OUT_DRACO_DIR, file)
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, dst)
    }
  }
  console.log('Copied local Draco decoders to public/draco/')
}

async function main() {
  await MeshoptSimplifier.ready
  await copyLocalDracoDecoders()
  fs.mkdirSync(OUT_MODELS_DIR, { recursive: true })

  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'draco3d.decoder': await draco3d.createDecoderModule(),
      'draco3d.encoder': await draco3d.createEncoderModule(),
    })

  const metadataOut = {
    generatedAt: new Date().toISOString(),
    totalSourceGlbsAudited: FIGURE_GLB_MANIFEST.length + WITHHELD_GLB_MODELS.length,
    publishedFiguresCount: FIGURE_GLB_MANIFEST.length,
    withheldModelsCount: WITHHELD_GLB_MODELS.length,
    withheldModels: WITHHELD_GLB_MODELS,
    figures: {},
  }

  let totalOrigBytes = 0
  let totalOptBytes = 0

  for (const item of FIGURE_GLB_MANIFEST) {
    const srcPath = path.join(SOURCE_GLB_DIR, item.sourceFile)
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Missing source GLB: ${srcPath}`)
    }
    const origBytes = fs.statSync(srcPath).size
    totalOrigBytes += origBytes

    console.log(
      `[${String(item.slotNumber).padStart(2, '0')}/55] Processing ${item.id} <- ${item.sourceFile} (${(origBytes / 1024 / 1024).toFixed(2)} MB)...`
    )

    const doc = await io.read(srcPath)
    const root = doc.getRoot()
    const extras = { ...(root.getAsset()?.extras || {}) }
    const origStats = countDocumentTriangles(doc)

    // 1. Convert legacy KHR_materials_pbrSpecularGlossiness to standard pbrMetallicRoughness if used
    const hasSpecGloss = root
      .listExtensionsUsed()
      .some((ext) => ext.extensionName === 'KHR_materials_pbrSpecularGlossiness')
    if (hasSpecGloss) {
      await doc.transform(metalRough())
    }

    // 2. Clean zero-duration ragdoll pose clips or trim excess clips on 39-50 clip models
    const allAnims = [...root.listAnimations()]
    for (const anim of allAnims) {
      const dur = getClipDurationSec(anim)
      const name = anim.getName() || ''
      const shouldRemove =
        item.stripZeroDurationClips ||
        dur <= 0.02 ||
        (Array.isArray(item.keepClips) && item.keepClips.length > 0 && !item.keepClips.includes(name))
      if (shouldRemove) {
        for (const ch of [...anim.listChannels()]) ch.dispose()
        for (const sp of [...anim.listSamplers()]) sp.dispose()
        anim.dispose()
      }
    }

    const activeAnims = root.listAnimations()
    const hasSkins = root.listSkins().length > 0
    const isAnimatedOrSkinned = activeAnims.length > 0 || hasSkins

    // 3. Deduplicate & resample animation keyframes cleanly
    if (activeAnims.length > 0) {
      await doc.transform(resample(), prune())
    } else {
      await doc.transform(dedup(), prune())
    }

    // 4. Compress oversized embedded textures safely (preserving alpha where present)
    await compressDocumentTextures(doc)

    // 5. Simplify & Draco-compress static high-poly sculptures (never alter skinned/animated rigs!)
    if (!isAnimatedOrSkinned) {
      if (origStats.tris > 85000) {
        const targetTris = origStats.hasVertexColors ? 85000 : 65000
        const ratio = Math.max(0.02, Math.min(0.85, targetTris / origStats.tris))
        await doc.transform(
          weld(),
          simplify({
            simplifier: MeshoptSimplifier,
            ratio,
            error: origStats.hasVertexColors ? 0.015 : 0.025,
          }),
          unweld(),
          weld(),
          prune()
        )
      }
      const postSimplify = countDocumentTriangles(doc)
      if (postSimplify.tris > 14000) {
        await doc.transform(
          draco({
            method: 'edgebreaker',
            quantizePosition: 14,
            quantizeNormal: 10,
            quantizeTexcoord: 12,
            quantizeColor: 10,
          })
        )
      }
    }

    // Re-attach preserved asset.extras attribution metadata
    if (Object.keys(extras).length > 0) {
      root.getAsset().extras = extras
    }

    const finalStats = countDocumentTriangles(doc)
    const finalClips = root.listAnimations().map((a, idx) => ({
      name: a.getName() || `Animation_${idx}`,
      durationSec: getClipDurationSec(a),
    }))

    let defaultClip = null
    if (finalClips.length > 0) {
      const preferred = item.preferredClip
        ? finalClips.find((c) => c.name === item.preferredClip)
        : null
      const idleMatch = finalClips.find((c) => /\bidle\b/i.test(c.name))
      defaultClip = (preferred || idleMatch || finalClips[0]).name
    }

    const outPath = path.join(OUT_MODELS_DIR, `${item.id}.glb`)
    await io.write(outPath, doc)
    const optBytes = fs.statSync(outPath).size
    totalOptBytes += optBytes

    const { creator, creatorUrl } = parseAuthorField(extras.author)

    metadataOut.figures[item.id] = {
      id: item.id,
      slotNumber: item.slotNumber,
      isLegacyId: item.isLegacyId,
      modelUrl: `/models/figures/${item.id}.glb`,
      sourceFile: item.sourceFile,
      name: item.name,
      category: item.category,
      series: item.series,
      rarity: item.rarity,
      desc: item.desc,
      originalSizeKB: Number((origBytes / 1024).toFixed(1)),
      optimizedSizeKB: Number((optBytes / 1024).toFixed(1)),
      originalTriangleCount: origStats.tris,
      triangleCount: finalStats.tris,
      meshCount: finalStats.meshes,
      materialCount: root.listMaterials().length,
      textureCount: root.listTextures().length,
      hasVertexColors: finalStats.hasVertexColors,
      hasAnimations: finalClips.length > 0,
      animationClips: finalClips,
      defaultClip,
      sketchfabTitle: extras.title || item.name,
      creator,
      creatorUrl,
      sourceUrl: extras.source || '',
      license: extras.license || 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
      ipStatus: item.ipStatus,
      ipNote: item.ipNote,
    }

    console.log(
      `   -> Saved public/models/figures/${item.id}.glb: ${(optBytes / 1024 / 1024).toFixed(2)} MB | tris=${origStats.tris}->${finalStats.tris} | clips=${finalClips.length}${defaultClip ? ` (default: ${defaultClip})` : ''}`
    )
  }

  fs.writeFileSync(OUT_METADATA_JSON, JSON.stringify(metadataOut, null, 2), 'utf-8')
  console.log('\n=== OPTIMIZATION COMPLETE ===')
  console.log(
    `Published 55 CC-BY-4.0 GLBs | Original Total: ${(totalOrigBytes / 1024 / 1024).toFixed(2)} MB -> Optimized Total: ${(totalOptBytes / 1024 / 1024).toFixed(2)} MB`
  )
  console.log(`Withheld 3 SKETCHFAB Standard GLBs (not copied to public/).`)
  console.log(`Saved metadata to ${OUT_METADATA_JSON}`)
}

main().catch((err) => {
  console.error('FATAL optimizeFigureGlbs error:', err)
  process.exit(1)
})
