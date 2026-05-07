import { useRef } from 'react'
import { Alert, Box, Button, IconButton, LinearProgress, Paper, Stack, Typography } from '@mui/material'
import Minimize from '@mui/icons-material/Minimize'

interface UploadToolArgs {
  envId: string
  path: string
  overwrite: boolean
  accept: string
  maxFiles: number
}

interface UploadProgress {
  loaded: number
  total?: number
  percent?: number
}

interface UploadToolInteractionPanelProps {
  visible: boolean
  args?: UploadToolArgs
  sshEnvName?: string
  selectedFiles: File[]
  uploadSubmitting: boolean
  uploadProgress: UploadProgress | null
  onSelectFiles: (files: File[]) => void
  onConfirm: () => void
  onCancel: () => void
  onMinimize: () => void
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B'
  }

  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unitIndex = 0

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }

  const precision = value >= 100 || unitIndex === 0 ? 0 : value >= 10 ? 1 : 2
  return `${value.toFixed(precision)} ${units[unitIndex]}`
}

export function UploadToolInteractionPanel({
  visible,
  args,
  sshEnvName,
  selectedFiles,
  uploadSubmitting,
  uploadProgress,
  onSelectFiles,
  onConfirm,
  onCancel,
  onMinimize,
}: UploadToolInteractionPanelProps) {
  const uploadFileInputRef = useRef<HTMLInputElement>(null)

  if (!visible || !args) {
    return null
  }

  return (
    <Paper
      elevation={1}
      sx={{
        mb: 2,
        p: 2,
        borderRadius: 2,
        border: '1px solid',
        borderColor: 'divider',
      }}
    >
      <Stack spacing={1.5}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
            文件上传请求
          </Typography>
          <IconButton size="small" onClick={onMinimize}>
            <Minimize sx={{ fontSize: 18 }} />
          </IconButton>
        </Box>
        <Typography variant="body2" color="text.secondary">
          环境: {sshEnvName || '加载中...'}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          目录: {args.path}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          覆盖: {args.overwrite ? '是' : '否'}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          文件上限: {args.maxFiles}
        </Typography>

        <input
          ref={uploadFileInputRef}
          type="file"
          multiple
          accept={args.accept}
          style={{ display: 'none' }}
          onChange={(event) => {
            const files = Array.from(event.target.files || [])
            onSelectFiles(files)
          }}
        />

        <Stack direction="row" spacing={1}>
          <Button
            size="small"
            variant="outlined"
            onClick={() => uploadFileInputRef.current?.click()}
            disabled={uploadSubmitting}
          >
            选择文件
          </Button>
          <Button
            size="small"
            variant="contained"
            onClick={onConfirm}
            disabled={uploadSubmitting || selectedFiles.length === 0}
          >
            {uploadSubmitting ? '上传中...' : '上传并继续'}
          </Button>
          <Button size="small" variant="text" color="inherit" onClick={onCancel}>
            取消
          </Button>
        </Stack>

        {uploadSubmitting && uploadProgress && (
          <Stack spacing={0.5}>
            <LinearProgress
              variant={typeof uploadProgress.percent === 'number' ? 'determinate' : 'indeterminate'}
              value={uploadProgress.percent ?? 0}
              sx={{ borderRadius: 1 }}
            />
            <Typography variant="caption" color="text.secondary">
              {typeof uploadProgress.percent === 'number'
                ? `上传中 ${uploadProgress.percent}% (${formatBytes(uploadProgress.loaded)} / ${formatBytes(uploadProgress.total || 0)})`
                : `上传中 (${formatBytes(uploadProgress.loaded)})`}
            </Typography>
          </Stack>
        )}

        {selectedFiles.length > 0 && (
          <Alert severity="info" sx={{ py: 0.5 }}>
            已选择 {selectedFiles.length} 个文件：
            {selectedFiles.map((file) => file.name).join(', ')}
          </Alert>
        )}
      </Stack>
    </Paper>
  )
}
