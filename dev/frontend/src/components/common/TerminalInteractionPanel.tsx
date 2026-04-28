import { Box, CircularProgress, IconButton, Paper, Typography } from '@mui/material'
import Stop from '@mui/icons-material/Stop'
import Terminal from '@mui/icons-material/Terminal'
import { XTermTerminal } from './XTermTerminal'

interface TerminalInteractionPanelProps {
  visible: boolean
  toolName?: string
  terminalKey: string
  snapshotOutput: string
  streamEvent?: {
    id: number
    mode: 'append' | 'replace' | 'reset'
    chunk?: string
  }
  onInput: (data: string) => void
  onResize: (size: { cols: number; rows: number }) => void
  onStop: () => void
  isStopping: boolean
}

export function TerminalInteractionPanel({
  visible,
  toolName,
  terminalKey,
  snapshotOutput,
  streamEvent,
  onInput,
  onResize,
  onStop,
  isStopping,
}: TerminalInteractionPanelProps) {
  if (!visible) {
    return null
  }

  return (
    <Paper
      elevation={2}
      sx={{
        mb: 2,
        overflow: 'hidden',
        borderRadius: 2,
        border: '1px solid',
        borderColor: 'divider',
      }}
    >
      <Box
        sx={{
          px: 2,
          py: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          backgroundColor: '#2d2d2d',
          color: '#fff',
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Terminal sx={{ fontSize: 18, color: '#4CAF50' }} />
          <Typography variant="caption" sx={{ fontWeight: 500 }}>
            {toolName || '交互式工具'}
          </Typography>
          <Typography variant="caption" sx={{ color: '#888', ml: 1 }}>
            (运行中 - 可输入)
          </Typography>
        </Box>
        <IconButton
          size="small"
          onClick={onStop}
          disabled={isStopping}
          sx={{
            color: '#888',
            '&:hover': { color: '#fff' },
            '&.Mui-disabled': { color: '#555' },
          }}
        >
          {isStopping ? <CircularProgress size={18} sx={{ color: '#fff' }} /> : <Stop sx={{ fontSize: 18 }} />}
        </IconButton>
      </Box>

      <XTermTerminal
        key={terminalKey}
        snapshotOutput={snapshotOutput}
        streamEvent={streamEvent}
        onInput={onInput}
        onResize={onResize}
        height={260}
      />
    </Paper>
  )
}
