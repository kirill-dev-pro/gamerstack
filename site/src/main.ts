import '@fontsource-variable/climate-crisis'
import '@fontsource-variable/gabarito'
import '@fontsource/press-start-2p'
import './style.css'
import { demos } from './demos.ts'
import { arena, compare, cursors, devices, hero, live } from './scenes.ts'
import { draw, everyFrame, play } from './stage.ts'
import { tanks } from './tanks.ts'
import { vignettes } from './vignettes.ts'

hero(() => {
  if (!wanted) toggle()
})
devices()
compare()
vignettes()
const computer = tanks()
const gallery = demos()
everyFrame(cursors)

const online = document.querySelector<HTMLElement>('#online')!
live.onPeople = (count) => {
  online.hidden = count === null
  online.textContent = `${count} online`
  if (count === null) cursors()
}

// On a phone the count would lie on the red button.
new IntersectionObserver((entries) => {
  const { isIntersecting } = entries.at(-1)!
  document.body.classList.toggle('steering', isIntersecting)
}).observe(document.querySelector('#gamepad')!)

// ---------- motion can be stopped, and starts stopped for who asked ----------

const pause = document.querySelector<HTMLButtonElement>('#pause')!
const calm = matchMedia('(prefers-reduced-motion: reduce)')
let wanted = !calm.matches

function apply() {
  const on = wanted && !document.hidden
  if (on) arena.start()
  else arena.stop()
  play(on)
  computer.run(on, wanted)
  gallery.run(on)
  if (wanted) live.want(on)
  else live.quit()
  pause.textContent = wanted ? 'Pause' : 'Play'
}
function toggle() {
  wanted = !wanted
  apply()
}
pause.addEventListener('click', toggle)
calm.addEventListener('change', () => {
  wanted = !calm.matches
  apply()
})
document.addEventListener('visibilitychange', apply)
apply()
void document.fonts.ready.then(() => draw(true))

// ---------- the prompt ----------

const idea = document.querySelector<HTMLElement>('#idea')!
const prompt = document.querySelector<HTMLElement>('#prompt')!
const copy = document.querySelector<HTMLButtonElement>('#copy')!
const DEFAULT_IDEA = idea.textContent!.trim()

for (const button of document.querySelectorAll<HTMLButtonElement>(
  '[data-idea]',
))
  button.addEventListener('click', () => {
    idea.textContent = button.textContent
  })
idea.addEventListener('blur', () => {
  if (!idea.textContent?.trim()) idea.textContent = DEFAULT_IDEA
})
idea.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') event.preventDefault()
})
idea.addEventListener('paste', (event) => {
  event.preventDefault()
  const pasted = event.clipboardData?.getData('text/plain') ?? ''
  document.execCommand('insertText', false, pasted.replace(/\s+/g, ' '))
})

const promptText = () =>
  [...prompt.querySelectorAll('p')]
    .map((p) => p.textContent!.replace(/\s+/g, ' ').trim())
    .join('\n\n')

let timer = 0
copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(promptText())
    copy.textContent = 'Copied. Paste it to your agent'
  } catch {
    getSelection()?.selectAllChildren(prompt)
    copy.textContent = 'Selected. Press copy on your keyboard'
  }
  clearTimeout(timer)
  timer = window.setTimeout(() => (copy.textContent = 'Copy the prompt'), 4000)
})

// ---------- the name at the end freezes as it comes into view ----------

const name = document.querySelector<HTMLElement>('#name')!
const freeze = () => {
  const { top } = name.getBoundingClientRect()
  const seen = Math.min(1, Math.max(0, (innerHeight - top) / name.offsetHeight))
  const year = calm.matches ? 1979 : Math.round(2050 - seen * 71)
  name.style.fontVariationSettings = `'YEAR' ${year}`
}
document.addEventListener('scroll', freeze, { passive: true })
freeze()
