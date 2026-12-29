// The Copy buttons of the editor windows that site/code.ts prints.
import '@fontsource-variable/ubuntu-sans-mono'
import './guide.css'

for (const editor of document.querySelectorAll('.editor')) {
  const button = editor.querySelector('button')!
  const code = editor.querySelector('code')!
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code.textContent!)
      button.textContent = 'Copied'
    } catch {
      getSelection()?.selectAllChildren(code)
      button.textContent = 'Selected'
    }
    setTimeout(() => (button.textContent = 'Copy'), 2_000)
  })
}
