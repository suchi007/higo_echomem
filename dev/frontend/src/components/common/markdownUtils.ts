export function escapeRawHtmlTags(input: string): string {
  const escapeTags = (text: string) =>
    text.replace(/<\/?[A-Za-z][^>]*>/g, (tag) =>
      tag
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
    )

  const escapeOutsideInlineCode = (line: string) => {
    let output = ''
    let plainBuffer = ''
    let inlineDelimiterLength = 0

    const flushPlainBuffer = () => {
      if (!plainBuffer) return
      output += escapeTags(plainBuffer)
      plainBuffer = ''
    }

    for (let i = 0; i < line.length;) {
      if (line[i] !== '`') {
        if (inlineDelimiterLength > 0) {
          output += line[i]
        } else {
          plainBuffer += line[i]
        }
        i += 1
        continue
      }

      let tickCount = 0
      while (line[i + tickCount] === '`') {
        tickCount += 1
      }

      if (inlineDelimiterLength === 0) {
        flushPlainBuffer()
        inlineDelimiterLength = tickCount
      } else if (tickCount >= inlineDelimiterLength) {
        inlineDelimiterLength = 0
      }

      output += line.slice(i, i + tickCount)
      i += tickCount
    }

    flushPlainBuffer()
    return output
  }

  const lines = input.split('\n')
  const escapedLines: string[] = []

  let fenceDelimiterChar: '`' | '~' | null = null
  let fenceDelimiterLength = 0

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*([`~]{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      const markerChar = marker[0] as '`' | '~'
      const markerLength = marker.length

      if (!fenceDelimiterChar) {
        fenceDelimiterChar = markerChar
        fenceDelimiterLength = markerLength
        escapedLines.push(line)
        continue
      }

      if (markerChar === fenceDelimiterChar && markerLength >= fenceDelimiterLength) {
        fenceDelimiterChar = null
        fenceDelimiterLength = 0
      }

      escapedLines.push(line)
      continue
    }

    if (fenceDelimiterChar) {
      escapedLines.push(line)
      continue
    }

    escapedLines.push(escapeOutsideInlineCode(line))
  }

  return escapedLines.join('\n')
}
