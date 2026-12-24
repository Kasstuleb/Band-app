/** Saving and picking files without a backend. */

export function saveFile(data: Blob, name: string) {
  const url = URL.createObjectURL(data)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  window.setTimeout(() => {
    a.remove()
    URL.revokeObjectURL(url)
  }, 4000)
}

export function pickFile(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const inp = document.createElement('input')
    inp.type = 'file'
    inp.accept = accept
    inp.multiple = multiple
    inp.style.display = 'none'
    document.body.appendChild(inp)
    inp.onchange = () => {
      resolve(inp.files ? [...inp.files] : [])
      inp.remove()
    }
    inp.addEventListener('cancel', () => {
      resolve([])
      inp.remove()
    })
    inp.click()
  })
}

export const safeName = (s: string) => s.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || 'song'
