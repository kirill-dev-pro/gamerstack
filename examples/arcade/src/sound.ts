// Short tones instead of sound files. Browsers allow them after the first click.
let audio: AudioContext | null = null

export function tone(from: number, to: number, ms: number, volume = 0.08) {
  audio ??= new AudioContext()
  const oscillator = audio.createOscillator()
  const gain = audio.createGain()
  const now = audio.currentTime
  const end = now + ms / 1_000
  oscillator.type = 'triangle'
  oscillator.frequency.setValueAtTime(from, now)
  oscillator.frequency.exponentialRampToValueAtTime(to, end)
  gain.gain.setValueAtTime(volume, now)
  gain.gain.exponentialRampToValueAtTime(0.0001, end)
  oscillator.connect(gain).connect(audio.destination)
  oscillator.start(now)
  oscillator.stop(end)
}
