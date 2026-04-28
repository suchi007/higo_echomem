import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, Typography } from '@mui/material'

interface ExternalLinkSafetyDialogProps {
  open: boolean
  url: string
  onClose: () => void
  onConfirmOpen: () => void
}

export function ExternalLinkSafetyDialog({
  open,
  url,
  onClose,
  onConfirmOpen,
}: ExternalLinkSafetyDialogProps) {
  const hostname = (() => {
    try {
      return new URL(url).hostname
    } catch {
      return '未知站点'
    }
  })()

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>链接安全提示</DialogTitle>
      <DialogContent dividers>
        <Typography sx={{ mb: 1 }}>即将打开外部链接，请确认目标地址安全可信。</Typography>
        <Typography variant="body2" sx={{ mb: 1 }}>
          目标域名：{hostname}
        </Typography>
        <Link href={url} target="_blank" rel="noopener noreferrer" underline="hover">
          {url}
        </Link>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>取消</Button>
        <Button variant="contained" onClick={onConfirmOpen}>新窗口打开</Button>
      </DialogActions>
    </Dialog>
  )
}
