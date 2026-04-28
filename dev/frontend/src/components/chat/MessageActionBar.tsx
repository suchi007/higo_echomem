import { memo, useCallback, useMemo, useState } from 'react'
import { Box, Button, Snackbar } from '@mui/material'
import ContentCopy from '@mui/icons-material/ContentCopy'
import CenterFocusStrong from '@mui/icons-material/CenterFocusStrong'
import type { DisplayMessage } from '../../types/message'
import { getMessageCopyMarkdown } from '../../types/message'

async function copyText(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }

  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.focus()
  textarea.select()
  document.execCommand('copy')
  document.body.removeChild(textarea)
}

export const MessageActionBar = memo(function MessageActionBar({ message }: { message: DisplayMessage }) {
  const [copiedOpen, setCopiedOpen] = useState(false)
  const copyTextValue = useMemo(() => getMessageCopyMarkdown(message), [message])
  const canCopy = Boolean(copyTextValue)
  const hasFocusAction = Boolean(message.focus)

  const handleCopy = useCallback(async () => {
    if (!copyTextValue) {
      return
    }

    try {
      await copyText(copyTextValue)
      setCopiedOpen(true)
    } catch (error) {
      console.error('复制消息失败:', error)
    }
  }, [copyTextValue])

  const handleFocus = useCallback(() => {
    if (!message.focus) {
      return
    }

    window.dispatchEvent(
      new CustomEvent('session:focusSelect', {
        detail: {
          focus: message.focus,
          messageId: message.id,
        },
      }),
    )
  }, [message.focus, message.id])

  if (!canCopy && !hasFocusAction) {
    return null
  }

  return (
    <>
      <Box sx={{ display: 'flex', justifyContent: 'flex-start', gap: 1, mt: 0.5 }}>
        {canCopy && (
          <Button
            size="small"
            startIcon={<ContentCopy fontSize="small" />}
            onClick={handleCopy}
            sx={{ minWidth: 0, px: 1.25, textTransform: 'none' }}
          >
            复制
          </Button>
        )}
        {hasFocusAction && (
          <Button
            size="small"
            startIcon={<CenterFocusStrong fontSize="small" />}
            onClick={handleFocus}
            sx={{ minWidth: 0, px: 1.25, textTransform: 'none' }}
          >
            聚焦
          </Button>
        )}
      </Box>
      <Snackbar
        open={copiedOpen}
        autoHideDuration={1500}
        onClose={() => setCopiedOpen(false)}
        message="已复制"
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      />
    </>
  )
})
