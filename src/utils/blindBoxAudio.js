// Synthesizer efek suara Blind Box berbasis Web Audio API (100% bebas hak cipta, ringan, tanpa file eksternal)

const MUTE_STORAGE_KEY = 'equestBlindBoxMuted'

let sharedAudioCtx = null

export function isBlindBoxMuted() {
  try {
    if (typeof localStorage === 'undefined') return false
    return localStorage.getItem(MUTE_STORAGE_KEY) === 'true'
  } catch (_) {
    return false
  }
}

export function setBlindBoxMuted(muted) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(MUTE_STORAGE_KEY, muted ? 'true' : 'false')
    }
  } catch (_) {}
}

function getAudioContext() {
  if (isBlindBoxMuted()) return null
  if (typeof window === 'undefined') return null
  const Ctx = window.AudioContext || window.webkitAudioContext
  if (!Ctx) return null
  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new Ctx()
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {})
    }
    return sharedAudioCtx
  } catch (_) {
    return null
  }
}

function playTone(ctx, { freq = 440, endFreq = null, type = 'sine', start = 0, duration = 0.15, gain = 0.08 }) {
  const now = ctx.currentTime + start
  const osc = ctx.createOscillator()
  const g = ctx.createGain()

  osc.type = type
  osc.frequency.setValueAtTime(freq, now)
  if (endFreq && endFreq > 0) {
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration)
  }

  g.gain.setValueAtTime(0.0001, now)
  g.gain.linearRampToValueAtTime(gain, now + Math.min(0.02, duration * 0.25))
  g.gain.exponentialRampToValueAtTime(0.0001, now + duration)

  osc.connect(g)
  g.connect(ctx.destination)

  osc.start(now)
  osc.stop(now + duration + 0.02)
}

export function playBoxPrepChime() {
  const ctx = getAudioContext()
  if (!ctx) return
  playTone(ctx, { freq: 523.25, type: 'sine', start: 0, duration: 0.14, gain: 0.045 })
  playTone(ctx, { freq: 659.25, type: 'triangle', start: 0.07, duration: 0.18, gain: 0.045 })
}

export function playBoxShakeTick(intensity = 0.5) {
  const ctx = getAudioContext()
  if (!ctx) return
  const clamped = Math.max(0, Math.min(1, Number(intensity) || 0.5))
  const baseFreq = 150 + clamped * 170
  // Ketukan guncangan kotak (rattle woody pop)
  playTone(ctx, {
    freq: baseFreq,
    endFreq: baseFreq * 0.62,
    type: 'triangle',
    start: 0,
    duration: 0.065,
    gain: 0.05 + clamped * 0.045,
  })
  playTone(ctx, {
    freq: baseFreq * 2.1,
    endFreq: baseFreq * 1.4,
    type: 'sine',
    start: 0.01,
    duration: 0.045,
    gain: 0.025 + clamped * 0.025,
  })
}

export function playBoxOpenBurst() {
  const ctx = getAudioContext()
  if (!ctx) return
  // Pop tutup kotak terlepas + kilau cahaya keluar
  playTone(ctx, { freq: 210, endFreq: 540, type: 'triangle', start: 0, duration: 0.16, gain: 0.09 })
  playTone(ctx, { freq: 587.33, endFreq: 880, type: 'sine', start: 0.08, duration: 0.24, gain: 0.07 })
  playTone(ctx, { freq: 1174.66, type: 'sine', start: 0.14, duration: 0.28, gain: 0.045 })
}

export function playRarityRevealSfx(rarity = 'Common') {
  const ctx = getAudioContext()
  if (!ctx) return
  const key = String(rarity || 'Common').toLowerCase()

  if (key === 'mythic') {
    // Fanfare megah berlapis khusus Mythic
    const notes = [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98]
    notes.forEach((f, idx) => {
      playTone(ctx, {
        freq: f,
        type: idx % 2 === 0 ? 'triangle' : 'sine',
        start: idx * 0.075,
        duration: 0.36 + idx * 0.05,
        gain: 0.075,
      })
    })
    playTone(ctx, { freq: 261.63, type: 'sine', start: 0.02, duration: 0.65, gain: 0.065 })
    playTone(ctx, { freq: 2093.0, type: 'sine', start: 0.46, duration: 0.5, gain: 0.045 })
    return
  }

  if (key === 'legendary') {
    // Fanfare emas elegan untuk Legendary
    const notes = [587.33, 739.99, 880.0, 1174.66, 1479.98]
    notes.forEach((f, idx) => {
      playTone(ctx, {
        freq: f,
        type: 'triangle',
        start: idx * 0.08,
        duration: 0.34,
        gain: 0.07,
      })
    })
    playTone(ctx, { freq: 293.66, type: 'sine', start: 0, duration: 0.55, gain: 0.055 })
    return
  }

  if (key === 'epic') {
    // Harmoni kejutan ungu untuk Epic
    const notes = [440.0, 554.37, 659.25, 880.0]
    notes.forEach((f, idx) => {
      playTone(ctx, {
        freq: f,
        type: 'triangle',
        start: idx * 0.075,
        duration: 0.28,
        gain: 0.065,
      })
    })
    return
  }

  if (key === 'rare') {
    // Arpeggio cerah untuk Rare
    const notes = [523.25, 659.25, 783.99, 1046.5]
    notes.forEach((f, idx) => {
      playTone(ctx, {
        freq: f,
        type: 'sine',
        start: idx * 0.065,
        duration: 0.22,
        gain: 0.058,
      })
    })
    return
  }

  // Common: chime sederhana & bersih
  playTone(ctx, { freq: 523.25, type: 'sine', start: 0, duration: 0.16, gain: 0.055 })
  playTone(ctx, { freq: 783.99, type: 'sine', start: 0.09, duration: 0.22, gain: 0.055 })
}
