import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { FIGURE_GLB_MANIFEST } from './figureGlbManifest.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const EQUEST_ROOT = path.resolve(__dirname, '..')
const OUT_THUMBS_DIR = path.join(EQUEST_ROOT, 'src', 'assets', 'figure-thumbnails')

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.json': 'application/json; charset=utf-8',
}

function findBrowserExecutable() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ]
  for (const p of candidates) {
    if (fs.existsSync(p)) return p
  }
  throw new Error('Tidak menemukan Chrome atau Edge untuk merender thumbnail WebGL.')
}

function buildRendererHtml(items) {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>GLB Thumbnail Renderer</title>
  <script type="importmap">
  {
    "imports": {
      "three": "/node_modules/three/build/three.module.js",
      "three/addons/": "/node_modules/three/examples/jsm/",
      "three/examples/jsm/": "/node_modules/three/examples/jsm/"
    }
  }
  </script>
</head>
<body style="margin:0;background:transparent;">
  <canvas id="c" width="512" height="512"></canvas>
  <script type="module">
    import * as THREE from 'three'
    import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
    import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
    import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'

    const ITEMS = ${JSON.stringify(items)};

    function computePosedBox(rootObj) {
      rootObj.updateMatrixWorld(true)
      const box = new THREE.Box3()
      const tmp = new THREE.Vector3()
      let countPts = 0
      rootObj.traverse((child) => {
        if (!child.isMesh || !child.geometry?.attributes?.position) return
        const pos = child.geometry.attributes.position
        const stride = Math.max(1, Math.floor(pos.count / 2200))
        for (let i = 0; i < pos.count; i += stride) {
          if (typeof child.getVertexPosition === 'function') {
            child.getVertexPosition(i, tmp)
          } else {
            tmp.fromBufferAttribute(pos, i)
          }
          tmp.applyMatrix4(child.matrixWorld)
          if (Number.isFinite(tmp.x) && Number.isFinite(tmp.y) && Number.isFinite(tmp.z)) {
            box.expandByPoint(tmp)
            countPts++
          }
        }
      })
      if (countPts === 0 || box.isEmpty()) box.setFromObject(rootObj)
      return box
    }

    function disposeObj(obj) {
      obj.traverse((c) => {
        if (c.geometry) c.geometry.dispose()
        if (c.material) {
          const ms = Array.isArray(c.material) ? c.material : [c.material]
          ms.forEach((m) => {
            if (!m) return
            if (m.map) m.map.dispose()
            if (m.normalMap) m.normalMap.dispose()
            if (m.roughnessMap) m.roughnessMap.dispose()
            if (m.metalnessMap) m.metalnessMap.dispose()
            if (m.emissiveMap) m.emissiveMap.dispose()
            m.dispose()
          })
        }
      })
    }

    async function run() {
      try {
        await fetch('/__log?msg=booting_webgl')
        const canvas = document.getElementById('c')
        const renderer = new THREE.WebGLRenderer({
          canvas,
          alpha: true,
          antialias: true,
          preserveDrawingBuffer: true,
        })
        renderer.outputColorSpace = THREE.SRGBColorSpace
        renderer.toneMapping = THREE.ACESFilmicToneMapping
        renderer.toneMappingExposure = 1.15
        renderer.setPixelRatio(1)
        renderer.setSize(512, 512, false)
        renderer.setClearColor(0x000000, 0)

        const scene = new THREE.Scene()
        const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 100)
        camera.position.set(0.68, 0.24, 3.45)
        camera.lookAt(0, 0, 0)

        const hemi = new THREE.HemisphereLight(0xffffff, 0xdbeafe, 1.45)
        hemi.position.set(0, 6, 0)
        scene.add(hemi)

        const key = new THREE.DirectionalLight(0xfffcf5, 1.85)
        key.position.set(2.8, 4.2, 3.8)
        scene.add(key)

        const fill = new THREE.DirectionalLight(0xe0f2fe, 0.95)
        fill.position.set(-3.2, 2.2, 2.4)
        scene.add(fill)

        const rim = new THREE.DirectionalLight(0x93c5fd, 0.95)
        rim.position.set(0, 2.6, -3.6)
        scene.add(rim)

        const stage = new THREE.Group()
        scene.add(stage)

        const draco = new DRACOLoader()
        draco.setDecoderPath('/draco/')
        const loader = new GLTFLoader()
        loader.setDRACOLoader(draco)
        loader.setMeshoptDecoder(MeshoptDecoder)

        for (const item of ITEMS) {
          try {
            const gltf = await new Promise((res, rej) => loader.load(item.modelUrl, res, undefined, rej))
            const model = gltf.scene || gltf.scenes[0]
            model.traverse((n) => {
              if (!n.isMesh) return
              n.frustumCulled = false
              const hasCol = Boolean(n.geometry?.attributes?.color)
              const mats = Array.isArray(n.material) ? n.material : [n.material]
              mats.forEach((m) => {
                if (!m) return
                if (m.map) m.map.colorSpace = THREE.SRGBColorSpace
                if (m.emissiveMap) m.emissiveMap.colorSpace = THREE.SRGBColorSpace
                if (hasCol && !m.map) m.vertexColors = true
                m.needsUpdate = true
              })
            })

            let mixer = null
            const validClips = (gltf.animations || []).filter((c) => c && c.duration > 0.02 && c.tracks?.length > 0)
            if (validClips.length > 0) {
              mixer = new THREE.AnimationMixer(model)
              const chosen =
                (item.preferredClip && validClips.find((c) => c.name === item.preferredClip)) ||
                validClips.find((c) => /\\bidle\\b/i.test(c.name)) ||
                validClips[0]
              const act = mixer.clipAction(chosen)
              act.play()
              mixer.update(Math.min(0.35, chosen.duration * 0.2))
            }

            const wrap = new THREE.Group()
            wrap.add(model)
            stage.add(wrap)

            const box = computePosedBox(model)
            const size = new THREE.Vector3()
            const center = new THREE.Vector3()
            box.getSize(size)
            box.getCenter(center)
            const maxDim = Math.max(size.x, size.y, size.z) || 1
            const scale = 1.48 / maxDim
            wrap.scale.setScalar(scale)
            wrap.position.set(
              -center.x * scale,
              -center.y * scale,
              -center.z * scale
            )

            renderer.render(scene, camera)
            await new Promise((r) => setTimeout(r, 10))
            renderer.render(scene, camera)

            const dataUrl = canvas.toDataURL('image/png')
            await fetch('/__save_thumb', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id: item.id, ok: true, dataUrl }),
            })

            if (mixer) mixer.stopAllAction()
            stage.remove(wrap)
            disposeObj(wrap)
          } catch (err) {
            await fetch('/__save_thumb', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id: item.id, ok: false, error: String(err?.message || err) }),
            })
          }
        }

        await fetch('/__done_thumbs', { method: 'POST' })
      } catch (fatalErr) {
        await fetch('/__done_thumbs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fatalError: String(fatalErr?.message || fatalErr) }),
        })
      }
    }

    run()
  </script>
</body>
</html>`
}

async function main() {
  // Clean up any leftover temp files from previous run
  for (const leftover of [
    path.join(EQUEST_ROOT, '__glb_thumb_renderer_temp.html'),
    path.join(EQUEST_ROOT, 'src', '__glb_thumb_renderer_temp.js'),
    path.join(EQUEST_ROOT, '.tmp_thumb_chrome_profile'),
  ]) {
    if (fs.existsSync(leftover)) {
      try {
        fs.rmSync(leftover, { recursive: true, force: true })
      } catch (_) {}
    }
  }

  fs.mkdirSync(OUT_THUMBS_DIR, { recursive: true })

  const manifestLite = FIGURE_GLB_MANIFEST.map((m) => ({
    id: m.id,
    modelUrl: `/models/figures/${m.id}.glb`,
    preferredClip: m.preferredClip || '',
  }))
  const htmlContent = buildRendererHtml(manifestLite)

  let savedCount = 0
  const errors = []
  let resolveDone
  const donePromise = new Promise((res) => {
    resolveDone = res
  })

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url, 'http://127.0.0.1')
    const pathname = decodeURIComponent(reqUrl.pathname)

    if (pathname === '/render') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(htmlContent)
      return
    }

    if (pathname === '/__log') {
      console.log('  [Browser]', reqUrl.searchParams.get('msg'))
      res.writeHead(200)
      res.end('ok')
      return
    }

    if (pathname === '/__save_thumb' && req.method === 'POST') {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', async () => {
        try {
          const payload = JSON.parse(Buffer.concat(chunks).toString('utf-8'))
          if (!payload.ok) {
            errors.push({ id: payload.id, error: payload.error })
            console.error(`  [FAIL] ${payload.id}: ${payload.error}`)
          } else {
            const b64 = payload.dataUrl.replace(/^data:image\/png;base64,/, '')
            const rawBuf = Buffer.from(b64, 'base64')
            let trimmed
            try {
              trimmed = await sharp(rawBuf).trim({ threshold: 2 }).toBuffer()
            } catch (_) {
              trimmed = rawBuf
            }
            const finalWebp = await sharp(trimmed)
              .resize(392, 392, {
                fit: 'contain',
                background: { r: 0, g: 0, b: 0, alpha: 0 },
              })
              .extend({
                top: 14,
                bottom: 14,
                left: 14,
                right: 14,
                background: { r: 0, g: 0, b: 0, alpha: 0 },
              })
              .webp({ quality: 90, alphaQuality: 95 })
              .toBuffer()

            const outFile = path.join(OUT_THUMBS_DIR, `${payload.id}.webp`)
            fs.writeFileSync(outFile, finalWebp)
            savedCount += 1
            console.log(
              `  [${String(savedCount).padStart(2, '0')}/55] ${payload.id}.webp (${(finalWebp.byteLength / 1024).toFixed(1)} KB)`
            )
          }
          res.writeHead(200)
          res.end('ok')
        } catch (e) {
          errors.push({ id: 'parse', error: e.message })
          res.writeHead(500)
          res.end(e.message)
        }
      })
      return
    }

    if (pathname === '/__done_thumbs' && req.method === 'POST') {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf-8')
        if (raw) {
          try {
            const parsed = JSON.parse(raw)
            if (parsed.fatalError) errors.push({ id: 'fatal', error: parsed.fatalError })
          } catch (_) {}
        }
        res.writeHead(200)
        res.end('done')
        resolveDone()
      })
      return
    }

    // Serve static files from /node_modules/three/... or /public/...
    let diskPath = null
    if (pathname.startsWith('/node_modules/three/')) {
      diskPath = path.join(EQUEST_ROOT, pathname)
    } else {
      diskPath = path.join(EQUEST_ROOT, 'public', pathname)
    }

    if (!diskPath || !fs.existsSync(diskPath) || fs.statSync(diskPath).isDirectory()) {
      res.writeHead(404)
      res.end('Not found')
      return
    }

    const ext = path.extname(diskPath).toLowerCase()
    res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'application/octet-stream' })
    fs.createReadStream(diskPath).pipe(res)
  })

  await new Promise((res) => server.listen(0, '127.0.0.1', res))
  const port = server.address().port
  const url = `http://127.0.0.1:${port}/render`
  console.log(`Started pure Node HTTP server at ${url}`)

  const browserExe = findBrowserExecutable()
  const userDataDir = path.join(os.tmpdir(), `equest_thumb_chrome_${Date.now()}`)
  const child = spawn(
    browserExe,
    [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--ignore-gpu-blocklist',
      '--enable-webgl',
      '--enable-unsafe-swiftshader',
      `--user-data-dir=${userDataDir}`,
      url,
    ],
    { stdio: 'ignore' }
  )

  const timeoutId = setTimeout(() => {
    errors.push({ id: 'timeout', error: 'Timed out waiting for headless WebGL renderer' })
    resolveDone()
  }, 120000)

  try {
    await donePromise
  } finally {
    clearTimeout(timeoutId)
    try {
      child.kill()
    } catch (_) {}
    server.close()
    try {
      await new Promise((r) => setTimeout(r, 700))
      if (fs.existsSync(userDataDir)) fs.rmSync(userDataDir, { recursive: true, force: true })
    } catch (_) {}
  }

  console.log(`\nThumbnail generation finished: ${savedCount}/55 succeeded, ${errors.length} errors.`)
  if (errors.length > 0) {
    console.error('Errors:', errors)
    process.exit(1)
  }
}

main().catch((err) => {
  console.error('FATAL generateFigureThumbnails error:', err)
  process.exit(1)
})
