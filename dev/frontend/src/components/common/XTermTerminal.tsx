import { Box } from '@mui/material'
import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'

interface XTermTerminalProps {
  snapshotOutput?: string
  streamEvent?: {
    id: number
    mode: 'append' | 'replace' | 'reset'
    chunk?: string
  }
  onInput: (data: string) => void
  onResize?: (size: { cols: number; rows: number }) => void
  height?: number
}

export function XTermTerminal({ snapshotOutput, streamEvent, onInput, onResize, height = 260 }: XTermTerminalProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const fitAddonRef = useRef<FitAddon | null>(null)
  const lastSnapshotRef = useRef('')
  const hasBootstrappedSnapshotRef = useRef(false)
  const onInputRef = useRef(onInput)
  const onResizeRef = useRef(onResize)

  useEffect(() => {
    onInputRef.current = onInput
  }, [onInput])

  useEffect(() => {
    onResizeRef.current = onResize
  }, [onResize])

  useEffect(() => {
    if (!hostRef.current) {
      return
    }

    const term = new Terminal({
      cursorBlink: true,
      convertEol: false,
      allowTransparency: false,
      scrollback: 4000,
      fontFamily: '"Fira Code", "Monaco", "Consolas", monospace',
      fontSize: 13,
      lineHeight: 1.35,
      theme: {
        background: '#1e1e1e',
        foreground: '#d4d4d4',
        cursor: '#4CAF50',
        cursorAccent: '#1e1e1e',
      },
    })
    const fitAddon = new FitAddon()

    terminalRef.current = term
    fitAddonRef.current = fitAddon

    term.loadAddon(fitAddon)
    term.open(hostRef.current)
    fitAddon.fit()
    onResizeRef.current?.({ cols: term.cols, rows: term.rows })
    term.focus()

    const resizeObserver = new ResizeObserver(() => {
      fitAddon.fit()
      onResizeRef.current?.({ cols: term.cols, rows: term.rows })
    })
    resizeObserver.observe(hostRef.current)

    const inputDisposable = term.onData((data) => {
      onInputRef.current(data)
    })

    return () => {
      inputDisposable.dispose()
      resizeObserver.disconnect()
      term.dispose()
      terminalRef.current = null
      fitAddonRef.current = null
      lastSnapshotRef.current = ''
      hasBootstrappedSnapshotRef.current = false
    }
  }, [])

  useEffect(() => {
    const term = terminalRef.current
    if (!term) {
      return
    }

    if (hasBootstrappedSnapshotRef.current) {
      return
    }

    const nextSnapshot = snapshotOutput || ''

    term.clear()
    term.reset()
    if (nextSnapshot) {
      term.write(nextSnapshot)
    }
    lastSnapshotRef.current = nextSnapshot
    hasBootstrappedSnapshotRef.current = true
  }, [snapshotOutput])

  useEffect(() => {
    const term = terminalRef.current
    if (!term || !streamEvent) {
      return
    }

    if (streamEvent.mode === 'reset') {
      term.clear()
      term.reset()
      lastSnapshotRef.current = ''
      return
    }

    if (streamEvent.mode === 'replace') {
      term.clear()
      term.reset()
      if (streamEvent.chunk) {
        term.write(streamEvent.chunk)
      }
      lastSnapshotRef.current = streamEvent.chunk || ''
      return
    }

    if (streamEvent.chunk) {
      term.write(streamEvent.chunk)
      lastSnapshotRef.current += streamEvent.chunk
    }
  }, [streamEvent])

  return (
    <Box
      sx={{
        height,
        backgroundColor: '#1e1e1e',
        overflow: 'hidden',
        px: 1.25,
        py: 1,
        boxSizing: 'border-box',
        '& .xterm': {
          height: '100%',
          boxSizing: 'border-box',
          overflow: 'hidden',
        },
        '& .xterm-viewport': {
          backgroundColor: '#1e1e1e',
          overflowY: 'auto',
          scrollbarWidth: 'thin',
          scrollbarColor: '#424242 #1e1e1e',
        },
        '& .xterm-viewport::-webkit-scrollbar': {
          width: '8px',
        },
        '& .xterm-viewport::-webkit-scrollbar-track': {
          background: '#1e1e1e',
        },
        '& .xterm-viewport::-webkit-scrollbar-thumb': {
          background: '#424242',
          borderRadius: '4px',
        },
        '& .xterm-screen': {
          width: '100% !important',
        },
        '& .xterm-helper-textarea': {
          opacity: 0,
        },
      }}
    >
      <Box ref={hostRef} sx={{ width: '100%', height: '100%' }} />
    </Box>
  )
}
