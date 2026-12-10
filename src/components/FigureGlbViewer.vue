<script setup>
import { ref, watch, onMounted, onUnmounted } from 'vue'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'

const props = defineProps({
  modelUrl: {
    type: String,
    required: true,
  },
  figureName: {
    type: String,
    default: 'Figure 3D',
  },
  rarity: {
    type: String,
    default: 'Common',
  },
  preferredClip: {
    type: String,
    default: '',
  },
  fallbackImage: {
    type: String,
    default: '',
  },
  autoRotate: {
    type: Boolean,
    default: true,
  },
  zoomLevel: {
    type: Number,
    default: 1.08,
  },
  compact: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['update:zoomLevel', 'loaded', 'error'])

const containerRef = ref(null)
const canvasRef = ref(null)
const isLoading = ref(true)
const loadProgress = ref(0)
const loadError = ref('')
const availableClips = ref([])
const activeClipName = ref('')
const isAnimationPlaying = ref(true)

let renderer = null
let scene = null
let camera = null
let turntableGroup = null
let currentModelRoot = null
let shadowDisc = null
let rarityRingMesh = null
let rimLight = null
let mixer = null
let currentAction = null
let loadedAnimations = []
let clock = null
let rafId = null
let resizeObserver = null
let loadToken = 0

// Interactive orbit state
let isPointerDown = false
let lastX = 0
let lastY = 0
let orbitYaw = 0.22
let orbitPitch = 0.08
const BASE_CAMERA_DIST = 3.48

// Shared singleton loader (lazy-Loads each GLB only when requested)
let sharedGltfLoader = null
function getGltfLoader() {
  if (!sharedGltfLoader) {
    const dracoLoader = new DRACOLoader()
    dracoLoader.setDecoderPath('/draco/')
    const loader = new GLTFLoader()
    loader.setDRACOLoader(dracoLoader)
    loader.setMeshoptDecoder(MeshoptDecoder)
    sharedGltfLoader = loader
  }
  return sharedGltfLoader
}

function getRarityTheme(rarity) {
  const key = String(rarity || 'Common').toLowerCase()
  if (key === 'mythic') {
    return { rimHex: 0xf43f5e, ringHex: 0xec4899, ringOpacity: 0.42 }
  }
  if (key === 'legendary') {
    return { rimHex: 0xf59e0b, ringHex: 0xf59e0b, ringOpacity: 0.36 }
  }
  if (key === 'epic') {
    return { rimHex: 0x8b5cf6, ringHex: 0x7c3aed, ringOpacity: 0.3 }
  }
  if (key === 'rare') {
    return { rimHex: 0x0ea5e9, ringHex: 0x0284c7, ringOpacity: 0.22 }
  }
  return { rimHex: 0x64748b, ringHex: 0x94a3b8, ringOpacity: 0.14 }
}

function formatClipLabel(rawName) {
  const clean = String(rawName || '')
    .replace(/\.glb$/i, '')
    .replace(/^C\d+_S\d+_Emote_/i, '')
    .replace(/^Batman_Nav_/i, '')
    .replace(/^Batman_Emote_/i, '')
    .replace(/^jes_bm_/i, '')
    .replace(/^jes_rct_/i, '')
    .replace(/_/g, ' ')
    .trim()
  if (!clean || clean.toLowerCase() === 'mixamo.com') return 'Dance Motion'
  if (clean.toLowerCase() === 'armatureaction') return 'Symbiote Action'
  return clean
}

function selectBestDefaultClip(clips, preferredName) {
  if (!Array.isArray(clips) || clips.length === 0) return null
  if (preferredName) {
    const exact = clips.find((c) => c.name === preferredName)
    if (exact) return exact
  }
  const idleClip = clips.find((c) => /\bidle\b/i.test(c.name))
  if (idleClip) return idleClip
  return clips[0]
}

function computePosedBoundingBox(rootObj) {
  rootObj.updateMatrixWorld(true)
  const box = new THREE.Box3()
  const tmp = new THREE.Vector3()
  let sampledPoints = 0

  rootObj.traverse((child) => {
    if (!child.isMesh || !child.geometry) return
    const posAttr = child.geometry.attributes?.position
    if (!posAttr || posAttr.count === 0) return

    const count = posAttr.count
    const stride = Math.max(1, Math.floor(count / 1800))
    for (let i = 0; i < count; i += stride) {
      if (typeof child.getVertexPosition === 'function') {
        child.getVertexPosition(i, tmp)
      } else {
        tmp.fromBufferAttribute(posAttr, i)
      }
      tmp.applyMatrix4(child.matrixWorld)
      if (Number.isFinite(tmp.x) && Number.isFinite(tmp.y) && Number.isFinite(tmp.z)) {
        box.expandByPoint(tmp)
        sampledPoints += 1
      }
    }
  })

  if (sampledPoints === 0 || box.isEmpty()) {
    box.setFromObject(rootObj)
  }
  return box
}

function disposeObject3D(obj) {
  if (!obj) return
  obj.traverse((child) => {
    if (child.geometry) {
      child.geometry.dispose()
    }
    if (child.material) {
      const mats = Array.isArray(child.material) ? child.material : [child.material]
      for (const m of mats) {
        if (!m) continue
        for (const prop of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
          if (m[prop] && typeof m[prop].dispose === 'function') {
            m[prop].dispose()
          }
        }
        if (typeof m.dispose === 'function') m.dispose()
      }
    }
  })
}

function clearActiveModel() {
  if (mixer) {
    mixer.stopAllAction()
    if (currentModelRoot) mixer.uncacheRoot(currentModelRoot)
    mixer = null
  }
  currentAction = null
  loadedAnimations = []
  availableClips.value = []
  activeClipName.value = ''

  if (currentModelRoot && turntableGroup) {
    turntableGroup.remove(currentModelRoot)
    disposeObject3D(currentModelRoot)
    currentModelRoot = null
  }
}

function createRadialShadowTexture() {
  const size = 128
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const ctx = c.getContext('2d')
  const g = ctx.createRadialGradient(size / 2, size / 2, 6, size / 2, size / 2, size / 2)
  g.addColorStop(0, 'rgba(15, 40, 82, 0.28)')
  g.addColorStop(0.55, 'rgba(15, 40, 82, 0.10)')
  g.addColorStop(1, 'rgba(15, 40, 82, 0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  const tex = new THREE.CanvasTexture(c)
  tex.needsUpdate = true
  return tex
}

function initThreeScene() {
  const container = containerRef.value
  const canvas = canvasRef.value
  if (!container || !canvas) return false

  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    })
  } catch (err) {
    loadError.value = 'WebGL tidak tersedia pada perangkat ini.'
    isLoading.value = false
    emit('error', err)
    return false
  }

  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.12
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))

  scene = new THREE.Scene()

  const minW = props.compact ? 140 : 260
  const minH = props.compact ? 140 : 220
  const width = Math.max(minW, container.clientWidth || (props.compact ? 220 : 380))
  const height = Math.max(minH, container.clientHeight || (props.compact ? 200 : 340))
  renderer.setSize(width, height, false)

  camera = new THREE.PerspectiveCamera(36, width / height, 0.05, 100)
  updateCameraPosition()

  // Studio 3-point + hemisphere lighting
  const hemiLight = new THREE.HemisphereLight(0xffffff, 0xdbeafe, 1.35)
  hemiLight.position.set(0, 6, 0)
  scene.add(hemiLight)

  const keyLight = new THREE.DirectionalLight(0xfffcf5, 1.75)
  keyLight.position.set(2.8, 4.2, 3.8)
  scene.add(keyLight)

  const fillLight = new THREE.DirectionalLight(0xe0f2fe, 0.85)
  fillLight.position.set(-3.2, 2.2, 2.4)
  scene.add(fillLight)

  const rTheme = getRarityTheme(props.rarity)
  rimLight = new THREE.DirectionalLight(rTheme.rimHex, 0.95)
  rimLight.position.set(0, 2.6, -3.6)
  scene.add(rimLight)

  // Floor contact shadow & subtle rarity studio ring
  const shadowGeo = new THREE.PlaneGeometry(1.9, 1.9)
  const shadowMat = new THREE.MeshBasicMaterial({
    map: createRadialShadowTexture(),
    transparent: true,
    depthWrite: false,
  })
  shadowDisc = new THREE.Mesh(shadowGeo, shadowMat)
  shadowDisc.rotation.x = -Math.PI / 2
  shadowDisc.position.y = -0.80
  scene.add(shadowDisc)

  const ringGeo = new THREE.RingGeometry(0.70, 0.78, 48)
  const ringMat = new THREE.MeshBasicMaterial({
    color: rTheme.ringHex,
    transparent: true,
    opacity: rTheme.ringOpacity,
    side: THREE.DoubleSide,
    depthWrite: false,
  })
  rarityRingMesh = new THREE.Mesh(ringGeo, ringMat)
  rarityRingMesh.rotation.x = -Math.PI / 2
  rarityRingMesh.position.y = -0.795
  scene.add(rarityRingMesh)

  turntableGroup = new THREE.Group()
  scene.add(turntableGroup)

  clock = new THREE.Clock()

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => handleResize())
    resizeObserver.observe(container)
  }

  startRenderLoop()
  return true
}

function applyRarityVisuals() {
  const rTheme = getRarityTheme(props.rarity)
  if (rimLight) {
    rimLight.color.setHex(rTheme.rimHex)
  }
  if (rarityRingMesh && rarityRingMesh.material) {
    rarityRingMesh.material.color.setHex(rTheme.ringHex)
    rarityRingMesh.material.opacity = rTheme.ringOpacity
  }
}

function handleResize() {
  const container = containerRef.value
  if (!container || !renderer || !camera) return
  const w = Math.max(props.compact ? 140 : 200, container.clientWidth)
  const h = Math.max(props.compact ? 140 : 180, container.clientHeight)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  renderer.setSize(w, h, false)
}

function updateCameraPosition() {
  if (!camera) return
  const zoom = Math.max(0.65, Math.min(1.8, Number(props.zoomLevel) || 1.08))
  const dist = BASE_CAMERA_DIST / zoom
  const clampedPitch = Math.max(-0.55, Math.min(0.75, orbitPitch))
  const cosP = Math.cos(clampedPitch)
  camera.position.set(
    Math.sin(orbitYaw) * cosP * dist,
    Math.sin(clampedPitch) * dist + 0.05,
    Math.cos(orbitYaw) * cosP * dist
  )
  camera.lookAt(0, -0.04, 0)
}

function playClipByName(clipName) {
  if (!mixer || loadedAnimations.length === 0) return
  const target = loadedAnimations.find((c) => c.name === clipName) || loadedAnimations[0]
  if (!target) return

  if (currentAction) {
    currentAction.fadeOut(0.18)
  }
  const action = mixer.clipAction(target)
  action.reset()
  action.setEffectiveTimeScale(1.0)
  action.setEffectiveWeight(1.0)
  action.setLoop(THREE.LoopRepeat, Infinity)
  action.fadeIn(0.18)
  action.play()
  action.paused = !isAnimationPlaying.value
  currentAction = action
  activeClipName.value = target.name
}

function toggleAnimationPlayback() {
  isAnimationPlaying.value = !isAnimationPlaying.value
  if (currentAction) {
    currentAction.paused = !isAnimationPlaying.value
  }
}

async function loadGlbModel(url) {
  if (!scene || !turntableGroup) return
  const myToken = ++loadToken
  clearActiveModel()

  isLoading.value = true
  loadProgress.value = 0
  loadError.value = ''
  isAnimationPlaying.value = true
  applyRarityVisuals()

  if (!url) {
    isLoading.value = false
    loadError.value = 'URL model 3D tidak ditemukan.'
    return
  }

  const loader = getGltfLoader()

  try {
    const gltf = await new Promise((resolve, reject) => {
      loader.load(
        url,
        (res) => resolve(res),
        (evt) => {
          if (myToken !== loadToken) return
          if (evt && evt.total > 0) {
            loadProgress.value = Math.min(99, Math.round((evt.loaded / evt.total) * 100))
          }
        },
        (err) => reject(err)
      )
    })

    if (myToken !== loadToken) {
      disposeObject3D(gltf.scene)
      return
    }

    const model = gltf.scene || gltf.scenes?.[0]
    if (!model) {
      throw new Error('Scene GLB kosong.')
    }

    // Prepare materials (enable vertexColors where COLOR_0 is present, ensure sRGB color textures)
    model.traverse((node) => {
      if (!node.isMesh) return
      node.frustumCulled = false
      const hasColorAttr = Boolean(node.geometry?.attributes?.color)
      const mats = Array.isArray(node.material) ? node.material : [node.material]
      mats.forEach((mat) => {
        if (!mat) return
        if (mat.map) {
          mat.map.colorSpace = THREE.SRGBColorSpace
        }
        if (mat.emissiveMap) {
          mat.emissiveMap.colorSpace = THREE.SRGBColorSpace
        }
        if (hasColorAttr && !mat.map) {
          mat.vertexColors = true
        }
        mat.needsUpdate = true
      })
    })

    // Filter real animations ONLY (duration > 0.02s — never invent fake animations)
    const validClips = (Array.isArray(gltf.animations) ? gltf.animations : []).filter(
      (clip) => clip && Number(clip.duration) > 0.02 && Array.isArray(clip.tracks) && clip.tracks.length > 0
    )

    loadedAnimations = validClips
    if (validClips.length > 0) {
      mixer = new THREE.AnimationMixer(model)
      availableClips.value = validClips.map((c) => ({
        name: c.name,
        label: formatClipLabel(c.name),
        durationSec: Number(c.duration.toFixed(2)),
      }))
      const chosen = selectBestDefaultClip(validClips, props.preferredClip)
      if (chosen) {
        playClipByName(chosen.name)
        // Advance 10ms so SkinnedMesh bones settle into initial pose before bounding-box normalization
        mixer.update(0.01)
      }
    } else {
      availableClips.value = []
      activeClipName.value = ''
    }

    // Wrap & normalize model scale + floor pivot consistently across all 55 models
    const wrapper = new THREE.Group()
    wrapper.add(model)
    turntableGroup.add(wrapper)

    const box = computePosedBoundingBox(model)
    const size = new THREE.Vector3()
    const center = new THREE.Vector3()
    box.getSize(size)
    box.getCenter(center)

    const maxDim = Math.max(size.x, size.y, size.z) || 1
    const targetSpan = 1.54
    const uniformScale = targetSpan / maxDim

    wrapper.scale.setScalar(uniformScale)
    wrapper.position.set(
      -center.x * uniformScale,
      -box.min.y * uniformScale - 0.78,
      -center.z * uniformScale
    )

    // Re-center vertically if wide horizontal diorama
    const scaledHeight = size.y * uniformScale
    if (scaledHeight < 1.25) {
      wrapper.position.y += (1.25 - scaledHeight) * 0.28
    }

    currentModelRoot = wrapper
    turntableGroup.rotation.y = 0
    orbitYaw = 0.22
    orbitPitch = 0.08
    updateCameraPosition()

    loadProgress.value = 100
    isLoading.value = false
    emit('loaded', {
      hasAnimations: validClips.length > 0,
      clipCount: validClips.length,
      activeClip: activeClipName.value,
    })
  } catch (err) {
    if (myToken !== loadToken) return
    console.error('Failed loading GLB figure:', url, err)
    isLoading.value = false
    loadError.value = 'Model 3D gagal dimuat. Menampilkan tampilan fallback gambar.'
    emit('error', err)
  }
}

function startRenderLoop() {
  const tick = () => {
    rafId = requestAnimationFrame(tick)
    if (!renderer || !scene || !camera) return
    const delta = clock ? Math.min(clock.getDelta(), 0.05) : 0.016

    if (mixer && isAnimationPlaying.value) {
      mixer.update(delta)
    }
    if (turntableGroup && props.autoRotate && !isPointerDown && !isLoading.value && !loadError.value) {
      turntableGroup.rotation.y += delta * 0.55
    }
    renderer.render(scene, camera)
  }
  rafId = requestAnimationFrame(tick)
}

function onPointerDown(e) {
  if (loadError.value) return
  isPointerDown = true
  lastX = e.clientX
  lastY = e.clientY
}

function onPointerMove(e) {
  if (!isPointerDown) return
  const dx = e.clientX - lastX
  const dy = e.clientY - lastY
  orbitYaw -= dx * 0.01
  orbitPitch = Math.max(-0.45, Math.min(0.68, orbitPitch + dy * 0.008))
  lastX = e.clientX
  lastY = e.clientY
  updateCameraPosition()
}

function onPointerUp() {
  isPointerDown = false
}

function onWheel(e) {
  e.preventDefault()
  const dir = e.deltaY > 0 ? -0.08 : 0.08
  const next = Math.max(0.75, Math.min(1.6, Number(((props.zoomLevel || 1.08) + dir).toFixed(2))))
  emit('update:zoomLevel', next)
}

function resetView() {
  orbitYaw = 0.22
  orbitPitch = 0.08
  if (turntableGroup) {
    turntableGroup.rotation.y = 0
  }
  updateCameraPosition()
}

function retryLoad() {
  loadGlbModel(props.modelUrl)
}

defineExpose({ resetView })

watch(
  () => props.zoomLevel,
  () => {
    updateCameraPosition()
  }
)

watch(
  () => props.rarity,
  () => {
    applyRarityVisuals()
  }
)

watch(
  () => props.modelUrl,
  (nextUrl) => {
    loadGlbModel(nextUrl)
  }
)

onMounted(() => {
  if (initThreeScene()) {
    loadGlbModel(props.modelUrl)
  }
})

onUnmounted(() => {
  loadToken += 1
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
  clearActiveModel()
  if (shadowDisc) disposeObject3D(shadowDisc)
  if (rarityRingMesh) disposeObject3D(rarityRingMesh)
  if (renderer) {
    renderer.dispose()
    renderer = null
  }
  scene = null
  camera = null
})
</script>

<template>
  <div
    ref="containerRef"
    class="relative flex h-full w-full items-center justify-center overflow-hidden select-none"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointerleave="onPointerUp"
    @wheel.passive="false"
    @wheel="onWheel"
  >
    <!-- WebGL Canvas -->
    <canvas
      v-show="!loadError"
      ref="canvasRef"
      class="h-full w-full cursor-grab active:cursor-grabbing touch-none"
    ></canvas>

    <!-- Status Badge Kanan Atas: Animasi Bawaan GLB vs Statis -->
    <div
      v-if="!isLoading && !loadError"
      class="absolute z-10 flex flex-wrap items-center justify-end gap-1.5"
      :class="compact ? 'top-2 right-2' : 'top-3 right-3'"
      @pointerdown.stop
    >
      <template v-if="compact">
        <span
          v-if="availableClips.length > 0"
          class="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 shadow-2xs backdrop-blur-xs"
        >
          <span class="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
          Animasi 3D
        </span>
        <span
          v-else
          class="rounded-full border border-slate-200 bg-white/88 px-2 py-0.5 text-[10px] font-medium text-slate-500 shadow-2xs backdrop-blur-xs"
        >
          3D Statis
        </span>
      </template>

      <template v-else-if="availableClips.length > 0">
        <button
          type="button"
          @click="toggleAnimationPlayback"
          class="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white/92 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 shadow-2xs backdrop-blur-xs transition hover:bg-emerald-50 cursor-pointer"
        >
          <span
            class="h-2 w-2 rounded-full"
            :class="isAnimationPlaying ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'"
          ></span>
          {{ isAnimationPlaying ? 'Animasi Aktif' : 'Animasi Dijeda' }}
        </button>

        <select
          v-if="availableClips.length > 1"
          :value="activeClipName"
          aria-label="Pilih klip animasi GLB"
          @change="playClipByName($event.target.value)"
          class="rounded-full border border-[#C5E4FA] bg-white/92 px-2.5 py-1 text-[11px] font-medium text-[#0A2540] shadow-2xs backdrop-blur-xs outline-none focus:border-[#2D6BE4] cursor-pointer"
        >
          <option v-for="clip in availableClips" :key="clip.name" :value="clip.name">
            {{ clip.label }} ({{ clip.durationSec }}s)
          </option>
        </select>
        <span
          v-else
          class="rounded-full border border-[#C5E4FA] bg-white/90 px-2.5 py-1 text-[11px] font-medium text-slate-600 shadow-2xs backdrop-blur-xs"
        >
          {{ availableClips[0]?.label }}
        </span>
      </template>

      <span
        v-else
        class="rounded-full border border-slate-200 bg-white/88 px-2.5 py-1 text-[11px] font-medium text-slate-500 shadow-2xs backdrop-blur-xs"
      >
        Model 3D Statis
      </span>
    </div>

    <!-- Lazy-Loading Progress Overlay -->
    <div
      v-if="isLoading"
      class="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-white/65 backdrop-blur-xs"
    >
      <div class="h-8 w-8 animate-spin rounded-full border-3 border-[#BAE0FC] border-t-[#2D6BE4]"></div>
      <p class="text-xs font-medium text-[#0A2540]">
        Memuat Model 3D GLB{{ loadProgress > 0 ? ` (${loadProgress}%)` : '...' }}
      </p>
    </div>

    <!-- Fallback jika GLB Gagal Dimuat -->
    <div
      v-if="loadError"
      class="z-10 flex h-full w-full flex-col items-center justify-center gap-2.5 p-4 text-center"
      @pointerdown.stop
    >
      <img
        v-if="fallbackImage"
        :src="fallbackImage"
        :alt="figureName"
        class="max-h-40 w-auto rounded-xl object-contain drop-shadow-md sm:max-h-48"
      />
      <p class="text-xs font-medium text-slate-600">
        {{ loadError }}
      </p>
      <button
        type="button"
        @click="retryLoad"
        class="rounded-lg bg-[#2D6BE4] px-3 py-1.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-blue-700 cursor-pointer"
      >
        Muat Ulang Model 3D
      </button>
    </div>
  </div>
</template>
