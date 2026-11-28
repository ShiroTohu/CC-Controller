/** The temporary lil-gui secret fields use the same trailing icon as React fields. */
export function addCopyButton(input: HTMLInputElement, label: string): void {
  const shell = input.parentElement
  if (!shell) return
  shell.classList.add('copy-input-shell', 'gui-copy-input-shell')
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'copy-input-button'
  button.title = `Copy ${label.toLowerCase()}`
  button.setAttribute('aria-label', button.title)
  const feedback = document.createElement('span')
  feedback.className = 'copy-input-feedback'
  feedback.setAttribute('role', 'status')
  const icon = (copied: boolean): SVGSVGElement => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    for (const [key, value] of Object.entries({
      width: '17',
      height: '17',
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.5',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    }))
      svg.setAttribute(key, value)
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute(
      'd',
      copied
        ? 'M5 12l4 4L19 6'
        : 'M9 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z M16 8V5a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3'
    )
    svg.append(path)
    return svg
  }
  button.append(icon(false))
  button.addEventListener('click', async () => {
    const value = input.value
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      if (!button.isConnected || input.value !== value) return
      button.replaceChildren(icon(true))
      button.title = 'Copied'
      feedback.textContent = 'Copied to clipboard.'
    } catch {
      if (!button.isConnected) return
      button.title = 'Clipboard unavailable. Select and copy the value manually.'
      feedback.textContent = button.title
      input.focus()
      input.select()
    }
  })
  shell.append(button, feedback)
}
