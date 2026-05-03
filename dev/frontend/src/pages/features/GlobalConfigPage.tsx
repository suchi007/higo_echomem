import { useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  Snackbar,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import Save from '@mui/icons-material/Save'
import DeleteOutline from '@mui/icons-material/DeleteOutline'
import Fullscreen from '@mui/icons-material/Fullscreen'
import FullscreenExit from '@mui/icons-material/FullscreenExit'
import Tune from '@mui/icons-material/Tune'
import Close from '@mui/icons-material/Close'
import {
  ApiError,
  clearUserGlobalPrompt,
  getUserGlobalPrompt,
  updateUserGlobalPrompt,
  type UserGlobalPromptSettings,
} from '../../api'

const MAX_PROMPT_LENGTH = 8000

function GlobalConfigPage() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [editorDialogOpen, setEditorDialogOpen] = useState(false)
  const [editorDialogMaximized, setEditorDialogMaximized] = useState(false)
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)
  const [settings, setSettings] = useState<UserGlobalPromptSettings | null>(null)
  const [content, setContent] = useState('')
  const [snackbar, setSnackbar] = useState<{
    open: boolean
    message: string
    severity: 'success' | 'error'
  }>({
    open: false,
    message: '',
    severity: 'success',
  })

  const trimmedContent = content.trim()
  const isDirty = settings !== null && content !== settings.content
  const isOverLimit = content.length > MAX_PROMPT_LENGTH
  const canSave = !loading && !saving && !clearing && !isOverLimit && isDirty
  const canClear = !loading && !saving && !clearing && (trimmedContent.length > 0 || settings?.isConfigured)

  const updatedAtText = useMemo(() => {
    if (!settings?.updatedAt) {
      return '未配置'
    }

    const date = new Date(settings.updatedAt)
    if (Number.isNaN(date.getTime())) {
      return '已配置'
    }

    return `最近更新：${date.toLocaleString()}`
  }, [settings?.updatedAt])

  const showSnackbar = (message: string, severity: 'success' | 'error') => {
    setSnackbar({ open: true, message, severity })
  }

  const loadSettings = async () => {
    try {
      setLoading(true)
      const response = await getUserGlobalPrompt()
      setSettings(response)
      setContent(response.content)
    } catch (error) {
      showSnackbar(error instanceof ApiError ? error.message : '加载全局配置失败', 'error')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadSettings()
  }, [])

  const handleSave = async () => {
    if (!canSave) {
      return
    }

    try {
      setSaving(true)
      const response = await updateUserGlobalPrompt({ content })
      setSettings(response)
      setContent(response.content)
      showSnackbar(response.isConfigured ? '用户全局提示词已保存' : '用户全局提示词已清空', 'success')
    } catch (error) {
      showSnackbar(error instanceof ApiError ? error.message : '保存失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleClear = async () => {
    if (!canClear) {
      return
    }

    try {
      setClearing(true)
      await clearUserGlobalPrompt()
      const clearedSettings: UserGlobalPromptSettings = {
        content: '',
        isConfigured: false,
      }
      setSettings(clearedSettings)
      setContent('')
      showSnackbar('用户全局提示词已清空', 'success')
    } catch (error) {
      showSnackbar(error instanceof ApiError ? error.message : '清空失败', 'error')
    } finally {
      setClearing(false)
    }
  }

  const handleRequestClear = () => {
    if (!canClear) {
      return
    }
    setClearConfirmOpen(true)
  }

  const handleCloseClearConfirm = () => {
    setClearConfirmOpen(false)
  }

  const handleConfirmClear = async () => {
    setClearConfirmOpen(false)
    await handleClear()
  }

  const handleCloseSnackbar = () => {
    setSnackbar((prev) => ({ ...prev, open: false }))
  }

  const handleOpenEditorDialog = () => {
    setEditorDialogOpen(true)
  }

  const handleCloseEditorDialog = () => {
    setEditorDialogOpen(false)
    setEditorDialogMaximized(false)
  }

  return (
    <Box>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} justifyContent="space-between" sx={{ mb: 3 }}>
        <Box>
          <Typography variant="h6" sx={{ color: '#21005D', mb: 0.5 }}>
            用户全局提示词
          </Typography>
          <Typography variant="body2" color="text.secondary">
            作用于当前用户的所有对话，适合填写长期有效的环境约束、目录结构、术语偏好和固定工作方式。
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center">
          <Chip
            icon={<Tune />}
            label={settings?.isConfigured ? '已配置' : '未配置'}
            sx={{
              bgcolor: settings?.isConfigured ? '#E8F5E9' : 'surface.main',
              color: settings?.isConfigured ? '#1B5E20' : 'text.secondary',
            }}
          />
          <Typography variant="caption" color="text.secondary">
            {updatedAtText}
          </Typography>
        </Stack>
      </Stack>

      <Card
        elevation={0}
        sx={{
          borderRadius: 3,
          border: '1px solid',
          borderColor: 'divider',
          p: 3,
        }}
      >
        <Stack spacing={3}>
          <Alert severity="info" sx={{ borderRadius: 2 }}>
            保存后会在后续请求的 system prompt 中自动注入。不要把临时任务写在这里，临时任务仍应直接发到当前会话。
          </Alert>

          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ p: 1.5, borderRadius: 2, bgcolor: '#F6F1FA' }}>
            <Box>
              <Typography variant="subtitle2" sx={{ color: '#2A1A4A', fontWeight: 700 }}>
                提示词编辑器
              </Typography>
              <Typography variant="caption" color="text.secondary">
                点击后进入弹窗编辑模式，避免页面内双滚动
              </Typography>
            </Box>
            <Button
              size="small"
              variant="text"
              onClick={handleOpenEditorDialog}
              sx={{ borderRadius: 10, px: 1.5, color: '#4D2F7A' }}
            >
              打开编辑器
            </Button>
          </Stack>
        </Stack>
      </Card>

      <Dialog
        open={editorDialogOpen}
        onClose={handleCloseEditorDialog}
        maxWidth={editorDialogMaximized ? false : 'md'}
        fullWidth
        fullScreen={editorDialogMaximized}
        PaperProps={{
          sx: {
            m: editorDialogMaximized ? 0 : undefined,
            width: '100%',
            height: editorDialogMaximized ? '100vh' : 'min(82vh, 920px)',
            maxWidth: editorDialogMaximized ? '100%' : undefined,
            maxHeight: editorDialogMaximized ? '100%' : undefined,
            borderRadius: editorDialogMaximized ? 0 : undefined,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          },
        }}
      >
        <DialogTitle
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
            pr: 1,
          }}
        >
          <Typography variant="h6" sx={{ color: '#21005D', fontWeight: 600 }}>
            编辑用户全局提示词
          </Typography>
          <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
            <Tooltip title={editorDialogMaximized ? '恢复窗口' : '全屏'}>
              <IconButton size="small" onClick={() => setEditorDialogMaximized((prev) => !prev)}>
                {editorDialogMaximized ? <FullscreenExit fontSize="small" /> : <Fullscreen fontSize="small" />}
              </IconButton>
            </Tooltip>
            <Tooltip title="关闭">
              <IconButton size="small" onClick={handleCloseEditorDialog}>
                <Close fontSize="small" />
              </IconButton>
            </Tooltip>
          </Box>
        </DialogTitle>
        <DialogContent
          dividers
          sx={{
            p: 3,
            flex: 1,
            minHeight: 0,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {loading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', flex: 1 }}>
              <CircularProgress size={28} />
            </Box>
          ) : (
            <TextField
              label="提示词内容"
              value={content}
              onChange={(event) => setContent(event.target.value)}
              multiline
              fullWidth
              error={isOverLimit}
              helperText={isOverLimit ? `内容长度不能超过 ${MAX_PROMPT_LENGTH} 个字符` : `已使用 ${content.length}/${MAX_PROMPT_LENGTH} 个字符`}
              placeholder={[
                '例如：',
                '1. 我常用的项目根目录是 /workspace/app',
                '2. 优先使用 pnpm，不要默认使用 npm',
                '3. 回答中保留关键命令和路径',
              ].join('\n')}
              sx={{
                flex: 1,
                minHeight: 0,
                '& .MuiInputBase-root': {
                  height: '100%',
                  alignItems: 'flex-start',
                  overflow: 'auto',
                },
                '& .MuiInputBase-inputMultiline': {
                  height: '100% !important',
                  overflow: 'auto !important',
                },
              }}
            />
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={handleCloseEditorDialog} color="inherit">
            关闭
          </Button>
          <Button
            variant="outlined"
            color="inherit"
            startIcon={clearing ? <CircularProgress size={16} color="inherit" /> : <DeleteOutline />}
            onClick={handleRequestClear}
            disabled={!canClear}
            sx={{
              borderRadius: 20,
              borderColor: 'rgba(103, 80, 164, 0.24)',
              color: 'text.secondary',
              '&:hover': {
                borderColor: 'rgba(103, 80, 164, 0.4)',
                backgroundColor: 'rgba(103, 80, 164, 0.04)',
              },
            }}
          >
            清空配置
          </Button>
          <Button
            variant="contained"
            startIcon={saving ? <CircularProgress size={16} sx={{ color: 'white' }} /> : <Save />}
            onClick={handleSave}
            disabled={!canSave}
            sx={{
              borderRadius: 20,
              color: 'white',
              background: 'linear-gradient(135deg, #6750A4 0%, #21005D 100%)',
              '&:hover': {
                background: 'linear-gradient(135deg, #7B61B5 0%, #3A1860 100%)',
              },
              '&.Mui-disabled': {
                color: 'rgba(255, 255, 255, 0.78)',
                background: 'linear-gradient(135deg, #9B8FC0 0%, #5A4A80 100%)',
              },
            }}
          >
            保存配置
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={snackbar.open}
        autoHideDuration={3000}
        onClose={handleCloseSnackbar}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert onClose={handleCloseSnackbar} severity={snackbar.severity} sx={{ width: '100%' }}>
          {snackbar.message}
        </Alert>
      </Snackbar>

      <Dialog open={clearConfirmOpen} onClose={handleCloseClearConfirm} maxWidth="xs" fullWidth>
        <DialogTitle>确认清空配置</DialogTitle>
        <DialogContent>
          <DialogContentText>
            该操作会清空当前用户的全局提示词配置，影响后续所有对话。确定继续吗？
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCloseClearConfirm} color="inherit">
            取消
          </Button>
          <Button onClick={handleConfirmClear} color="error" variant="contained" disabled={clearing}>
            确认清空
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}

export default GlobalConfigPage