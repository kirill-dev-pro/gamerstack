// The speaker of an old PC: one square wave and nothing else. Browsers allow
// sound after the first click.
let audio: AudioContext | null = null
let muted = false

/** Notes in Hz, one after another; 0 is a pause. */
function beep(notes: number[], each: number, volume = 0.025): void {
  if (muted) return
  audio ??= new AudioContext()
  const oscillator = audio.createOscillator()
  const gain = audio.createGain()
  oscillator.type = 'square'
  let at = audio.currentTime
  for (const note of notes) {
    oscillator.frequency.setValueAtTime(note || 1, at)
    gain.gain.setValueAtTime(note ? volume : 0, at)
    at += each / 1_000
  }
  oscillator.connect(gain).connect(audio.destination)
  oscillator.start()
  oscillator.stop(at)
}

const rumble = (steps: number, from: number) =>
  Array.from(
    { length: steps },
    (_, i) => (from * (0.4 + Math.random())) / (1 + i / 4),
  )

export function mute(on: boolean): void {
  muted = on
}

/** Sounds for what `room.send()` told. */
export function play(name: string, data: unknown, me: string): void {
  if (name === 'shot') {
    // Only the own ones: eight guns at once are noise.
    if ((data as { by: string }).by === me) beep([900, 640, 420, 260], 14)
  } else if (name === 'boom') beep(rumble(14, 220), 18)
  else if (name === 'lost')
    beep([330, 0, 311, 0, 294, 0, ...rumble(20, 160)], 55)
  else if (name === 'won') beep([392, 523, 659, 784, 0, 659, 784, 1047], 75)
}
export const hello = () => beep([262, 330, 392, 523], 60)
