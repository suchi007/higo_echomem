import { useState, useEffect, useCallback, useRef } from 'react'
import {
  Box,
  Card,
  CardContent,
  Typography,
  Button,
  Chip,
  IconButton,
  Stack,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  CircularProgress,
  Alert,
  Snackbar,
  Tooltip,
} from '@mui/material'
import Delete from '@mui/icons-material/Delete'
import Add from '@mui/icons-material/Add'
import Computer from '@mui/icons-material/Computer'
import Refresh from '@mui/icons-material/Refresh'
import Language from '@mui/icons-material/Language'
import ContentCopy from '@mui/icons-material/ContentCopy'
import OpenInNew from '@mui/icons-material/OpenInNew'
import PushPin from '@mui/icons-material/PushPin'
import PushPinOutlined from '@mui/icons-material/PushPinOutlined'
import type { SSHEnvironment } from '../../api/types'
import {
  getSSHEnvironments,
  createSSHEnvironment,
  deleteSSHEnvironment,
  healthCheckSSHEnvironment,
  restartSSHEnvironment,
  setDefaultSSHEnvironment,
  getSSHEnvironmentAccessMappings,
  healthCheckSSHEnvironmentAccessMappings,
  healthCheckSSHEnvironmentAccessMapping,
  createSSHEnvironmentAccessMapping,
  deleteSSHEnvironmentAccessMapping,
} from '../../api/services'
import { ApiError } from '../../api/client'
import type { AccessMapping } from '../../api/types'

interface FormData {
  name: string
  host: string
  port: number
  username: string
  authType: 'password' | 'key'
  authValue: string
  networkEnvironmentId: string
}

const initialFormData: FormData = {
  name: '',
  host: '',
  port: 22,
  username: '',
  authType: 'password',
  authValue: '',
  networkEnvironmentId: 'default',
}

interface MappingFormData {
  label: string
  targetPort: number
}

const initialMappingFormData: MappingFormData = {
  label: '',
  targetPort: 8080,
}

function SandboxPage() {
  const [environments, setEnvironments] = useState<SSHEnvironment[]>([])
  const [loading, setLoading] = useState(false)
  const [openDialog, setOpenDialog] = useState(false)
  // 使用 ref 防止 React Strict Mode 导致的重复请求，同时确保页面切换时能重新加载
  const hasInitializedRef = useRef(false)
  const [formData, setFormData] = useState<FormData>(initialFormData)
  const [submitting, setSubmitting] = useState(false)
  const [checkingStatus, setCheckingStatus] = useState<Record<string, boolean>>({})
  const [reconnecting, setReconnecting] = useState<Record<string, boolean>>({})
  const [deleting, setDeleting] = useState<Record<string, boolean>>({})
  const [settingDefault, setSettingDefault] = useState<Record<string, boolean>>({})
  const [snackbar, setSnackbar] = useState<{ open: boolean; message: string; severity: 'success' | 'error' }>({
    open: false,
    message: '',
    severity: 'success',
  })
  const [mappingDialogOpen, setMappingDialogOpen] = useState(false)
  const [mappingEnv, setMappingEnv] = useState<SSHEnvironment | null>(null)
  const [mappingList, setMappingList] = useState<AccessMapping[]>([])
  const [mappingLoading, setMappingLoading] = useState(false)
  const [mappingSubmitting, setMappingSubmitting] = useState(false)
  const [mappingDeleting, setMappingDeleting] = useState<Record<string, boolean>>({})
  const [mappingChecking, setMappingChecking] = useState<Record<string, boolean>>({})
  const [mappingCheckingAll, setMappingCheckingAll] = useState(false)
  const [mappingFormData, setMappingFormData] = useState<MappingFormData>(initialMappingFormData)
  const envSnapshotRequestSeqRef = useRef(0)
  const envSnapshotAppliedSeqRef = useRef(0)
  const envSnapshotPollInFlightRef = useRef(false)
  const reconnectPolling = environments.some((env) => env.reconnectState === 'reconnecting')

  const refreshEnvironmentsSnapshot = useCallback(async (mode: 'interactive' | 'poll' = 'interactive') => {
    if (mode === 'poll' && envSnapshotPollInFlightRef.current) {
      return null
    }

    const requestSeq = ++envSnapshotRequestSeqRef.current
    if (mode === 'poll') {
      envSnapshotPollInFlightRef.current = true
    }

    try {
      const data = await getSSHEnvironments()
      if (requestSeq < envSnapshotAppliedSeqRef.current) {
        return null
      }

      envSnapshotAppliedSeqRef.current = requestSeq
      setEnvironments(data)
      return data
    } finally {
      if (mode === 'poll') {
        envSnapshotPollInFlightRef.current = false
      }
    }
  }, [])

  // 加载 SSH 环境列表（主状态仅由后端快照驱动）
  const loadEnvironments = useCallback(async () => {
    setLoading(true)
    try {
      const data = await refreshEnvironmentsSnapshot('interactive')
      if (!data) {
        return
      }
    } catch (error) {
      console.error('加载 SSH 环境失败:', error)
      showSnackbar('加载 SSH 环境列表失败', 'error')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!reconnectPolling) {
      return
    }

    const timer = window.setInterval(() => {
      void refreshEnvironmentsSnapshot('poll').catch((error) => {
        console.error('重连状态刷新失败:', error)
      })
    }, 3000)

    return () => {
      window.clearInterval(timer)
    }
  }, [refreshEnvironmentsSnapshot, reconnectPolling])

  useEffect(() => {
    // 防止 React Strict Mode 导致的重复请求，同时确保页面切换时能重新加载
    if (hasInitializedRef.current) {
      return
    }
    hasInitializedRef.current = true
    loadEnvironments()
  }, [])

  const showSnackbar = (message: string, severity: 'success' | 'error') => {
    setSnackbar({ open: true, message, severity })
  }

  const handleCloseSnackbar = () => {
    setSnackbar(prev => ({ ...prev, open: false }))
  }

  const handleOpenDialog = () => {
    setFormData(initialFormData)
    setOpenDialog(true)
  }

  const handleCloseDialog = () => {
    setOpenDialog(false)
  }

  const handleFormChange = (field: keyof FormData, value: string | number) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const handleSubmit = async () => {
    if (!formData.name || !formData.host || !formData.username) {
      showSnackbar('请填写必填项', 'error')
      return
    }

    setSubmitting(true)
    try {
      await createSSHEnvironment(formData)
      showSnackbar('SSH 环境创建成功', 'success')
      handleCloseDialog()
      loadEnvironments()
    } catch (error) {
      console.error('创建 SSH 环境失败:', error)
      showSnackbar(error instanceof ApiError ? error.message : '创建失败', 'error')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (!confirm('确定要删除这个 SSH 环境吗？')) {
      return
    }

    setDeleting(prev => ({ ...prev, [id]: true }))
    try {
      await deleteSSHEnvironment(id)
      showSnackbar('SSH 环境已删除', 'success')
      // 立即从列表中移除，不等待重新加载
      setEnvironments(prev => prev.filter(env => env.id !== id))
    } catch (error) {
      console.error('删除 SSH 环境失败:', error)
      showSnackbar(error instanceof ApiError ? error.message : '删除失败', 'error')
      // 如果是 404 错误，说明环境已经被删除，也从列表中移除
      if (error instanceof ApiError && error.code === 40400) {
        setEnvironments(prev => prev.filter(env => env.id !== id))
      }
    } finally {
      setDeleting(prev => ({ ...prev, [id]: false }))
    }
  }

  const handleHealthCheck = async (id: string) => {
    setCheckingStatus(prev => ({ ...prev, [id]: true }))
    try {
      const result = await healthCheckSSHEnvironment(id)
      showSnackbar(`健康状态: ${getStatusText(result.status)}`, result.status === 'healthy' ? 'success' : 'error')
    } catch (error) {
      console.error('健康检查失败:', error)
      showSnackbar('健康检查失败', 'error')
    } finally {
      setCheckingStatus(prev => ({ ...prev, [id]: false }))
    }
  }

  const handleForceReconnect = async (id: string) => {
    setReconnecting(prev => ({ ...prev, [id]: true }))
    const startedAtIso = new Date().toISOString()
    setEnvironments((prev) =>
      prev.map((env) =>
        env.id === id
          ? {
              ...env,
              status: 'reconnecting',
              reconnectState: 'reconnecting',
              reconnectStartedAt: startedAtIso,
              reconnectingDurationSeconds: 0,
            }
          : env,
      ),
    )
    try {
      const result = await restartSSHEnvironment(id)
      showSnackbar(result.message, 'success')
      await loadEnvironments()
    } catch (error) {
      console.error('强制重连失败:', error)
      await loadEnvironments()
      showSnackbar(error instanceof ApiError ? error.message : '强制重连失败', 'error')
    } finally {
      setReconnecting(prev => ({ ...prev, [id]: false }))
    }
  }

  const handleSetDefault = async (id: string) => {
    setSettingDefault((prev) => ({ ...prev, [id]: true }))
    try {
      await setDefaultSSHEnvironment(id)
      await refreshEnvironmentsSnapshot('interactive')
      showSnackbar('默认 SSH 环境已更新', 'success')
    } catch (error) {
      console.error('设置默认 SSH 环境失败:', error)
      showSnackbar(error instanceof ApiError ? error.message : '设置默认 SSH 环境失败', 'error')
    } finally {
      setSettingDefault((prev) => ({ ...prev, [id]: false }))
    }
  }

  const loadMappings = useCallback(async (envId: string) => {
    setMappingLoading(true)
    try {
      const data = await getSSHEnvironmentAccessMappings(envId)
      setMappingList(data)
    } catch (error) {
      console.error('加载访问映射失败:', error)
      showSnackbar(error instanceof ApiError ? error.message : '加载访问映射失败', 'error')
    } finally {
      setMappingLoading(false)
    }
  }, [])

  const handleRefreshAllMappingsHealth = async () => {
    if (!mappingEnv) {
      return
    }

    setMappingCheckingAll(true)
    try {
      const data = await healthCheckSSHEnvironmentAccessMappings(mappingEnv.id)
      setMappingList(data)
      showSnackbar('映射健康状态已刷新', 'success')
    } catch (error) {
      console.error('刷新映射健康状态失败:', error)
      showSnackbar(error instanceof ApiError ? error.message : '刷新映射健康状态失败', 'error')
    } finally {
      setMappingCheckingAll(false)
    }
  }

  const handleRefreshMappingHealth = async (mappingId: string) => {
    if (!mappingEnv) {
      return
    }

    setMappingChecking((prev) => ({ ...prev, [mappingId]: true }))
    try {
      const updated = await healthCheckSSHEnvironmentAccessMapping(mappingEnv.id, mappingId)
      setMappingList((prev) => prev.map((item) => (item.id === mappingId ? updated : item)))
    } catch (error) {
      console.error('刷新单个映射健康状态失败:', error)
      showSnackbar(error instanceof ApiError ? error.message : '刷新单个映射健康状态失败', 'error')
    } finally {
      setMappingChecking((prev) => ({ ...prev, [mappingId]: false }))
    }
  }

  const handleOpenMappingDialog = async (env: SSHEnvironment) => {
    setMappingEnv(env)
    setMappingFormData({ ...initialMappingFormData })
    setMappingDialogOpen(true)
    await loadMappings(env.id)
  }

  const handleCloseMappingDialog = () => {
    setMappingDialogOpen(false)
    setMappingEnv(null)
    setMappingList([])
  }

  const handleCreateMapping = async () => {
    if (!mappingEnv) {
      return
    }
    if (!mappingFormData.targetPort || mappingFormData.targetPort < 1 || mappingFormData.targetPort > 65535) {
      showSnackbar('端口范围必须在 1-65535', 'error')
      return
    }

    setMappingSubmitting(true)
    try {
      await createSSHEnvironmentAccessMapping(mappingEnv.id, {
        targetPort: mappingFormData.targetPort,
        ...(mappingFormData.label.trim() ? { label: mappingFormData.label.trim() } : {}),
      })
      showSnackbar('访问映射创建成功', 'success')
      setMappingFormData((prev) => ({ ...prev, label: '' }))
      await loadMappings(mappingEnv.id)
    } catch (error) {
      console.error('创建访问映射失败:', error)
      showSnackbar(error instanceof ApiError ? error.message : '创建访问映射失败', 'error')
    } finally {
      setMappingSubmitting(false)
    }
  }

  const handleDeleteMapping = async (mappingId: string) => {
    if (!mappingEnv) {
      return
    }
    setMappingDeleting((prev) => ({ ...prev, [mappingId]: true }))
    try {
      await deleteSSHEnvironmentAccessMapping(mappingEnv.id, mappingId)
      setMappingList((prev) => prev.filter((item) => item.id !== mappingId))
      showSnackbar('访问映射已删除', 'success')
    } catch (error) {
      console.error('删除访问映射失败:', error)
      showSnackbar(error instanceof ApiError ? error.message : '删除访问映射失败', 'error')
    } finally {
      setMappingDeleting((prev) => ({ ...prev, [mappingId]: false }))
    }
  }

  const handleCopyMappingUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      showSnackbar('链接已复制', 'success')
    } catch {
      showSnackbar('复制失败，请手动复制', 'error')
    }
  }

  const getStatusText = (status: string) => {
    const statusMap: Record<string, string> = {
      healthy: '健康',
      reconnecting: '重连中',
      dead: '死链',
      fault: '故障',
      unhealthy: '异常',
      disconnected: '未连接',
      degraded: '性能下降',
      unknown: '未知',
      ACTIVE: '可用',
      INACTIVE: '已停用',
      active: '可用',
      inactive: '已停用',
      error: '错误',
    }
    return statusMap[status] || status
  }

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'healthy':
        return { bg: 'rgba(46, 125, 50, 0.12)', color: '#2E7D32' }
      case 'reconnecting':
        return { bg: 'rgba(237, 108, 2, 0.12)', color: '#ED6C02' }
      case 'dead':
      case 'fault':
        return { bg: 'rgba(179, 38, 30, 0.12)', color: '#B3261E' }
      case 'disconnected':
      case 'unknown':
        return { bg: 'rgba(158, 158, 158, 0.12)', color: '#757575' }
      case 'error':
      case 'unhealthy':
        return { bg: 'rgba(179, 38, 30, 0.12)', color: '#B3261E' }
      case 'ACTIVE':
      case 'active':
        return { bg: 'rgba(46, 125, 50, 0.12)', color: '#2E7D32' }
      case 'INACTIVE':
      case 'inactive':
        return { bg: 'rgba(158, 158, 158, 0.12)', color: '#757575' }
      case 'degraded':
        return { bg: 'rgba(237, 108, 2, 0.12)', color: '#ED6C02' }
      default:
        return { bg: 'rgba(158, 158, 158, 0.12)', color: '#757575' }
    }
  }

  const formatDuration = (seconds: number) => {
    const normalized = Math.max(0, seconds)
    const h = Math.floor(normalized / 3600)
    const m = Math.floor((normalized % 3600) / 60)
    const s = normalized % 60
    if (h > 0) {
      return `${h}h ${m}m ${s}s`
    }
    if (m > 0) {
      return `${m}m ${s}s`
    }
    return `${s}s`
  }

  return (
    <Box>
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: { xs: 'stretch', sm: 'center' },
          flexDirection: { xs: 'column', sm: 'row' },
          gap: 1.5,
          mb: 3,
        }}
      >
        <Typography variant="h6" sx={{ color: '#21005D' }}>
          SSH 环境管理
        </Typography>
        <Box
          sx={{
            display: 'flex',
            gap: 1,
            flexWrap: 'wrap',
            justifyContent: { xs: 'flex-start', sm: 'flex-end' },
          }}
        >
          <Button
            variant="outlined"
            startIcon={<Refresh />}
            onClick={() => {
              hasInitializedRef.current = false
              loadEnvironments()
            }}
            disabled={loading}
            sx={{
              borderRadius: 20,
              borderColor: '#6750A4',
              color: '#6750A4',
              whiteSpace: 'nowrap',
            }}
          >
            刷新
          </Button>
          <Button
            variant="contained"
            startIcon={<Add />}
            onClick={handleOpenDialog}
            sx={{
              borderRadius: 20,
              background: 'linear-gradient(135deg, #6750A4 0%, #21005D 100%)',
              whiteSpace: 'nowrap',
              '&:hover': {
                background: 'linear-gradient(135deg, #7B61B5 0%, #3A1860 100%)',
              },
            }}
          >
            新建环境
          </Button>
        </Box>
      </Box>

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
          <CircularProgress sx={{ color: '#6750A4' }} />
        </Box>
      ) : environments.length === 0 ? (
        <Box sx={{ textAlign: 'center', py: 8 }}>
          <Computer sx={{ fontSize: 64, color: '#ccc', mb: 2 }} />
          <Typography variant="body1" color="text.secondary">
            暂无 SSH 环境，点击"新建环境"创建
          </Typography>
        </Box>
      ) : (
        <Box
          sx={{
            display: 'grid',
            gap: 2,
            // auto-fit collapses empty tracks so small card counts do not leave phantom columns.
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 360px))',
            justifyContent: 'start',
          }}
        >
          {environments.map((env) => {
            const reconnectDurationSeconds =
              env.reconnectState === 'reconnecting'
                ? Math.max(0, env.reconnectingDurationSeconds || 0)
                : 0

            const displayStatus =
              env.reconnectState === 'reconnecting'
                ? 'reconnecting'
                : env.status
            const statusColor = getStatusColor(displayStatus)
            return (
              <Card
                key={env.id}
                elevation={0}
                sx={{
                  borderRadius: 3,
                  border: '1px solid',
                  borderColor: 'divider',
                  transition: 'box-shadow 0.2s',
                  '&:hover': {
                    boxShadow: 2,
                  },
                }}
              >
                <CardContent sx={{ p: 3 }}>
                    <Box sx={{ display: 'flex', alignItems: 'flex-start', mb: 2 }}>
                      <Box
                        sx={{
                          width: 48,
                          height: 48,
                          borderRadius: 2,
                          bgcolor: 'surface.main',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          mr: 2,
                        }}
                      >
                        <Computer sx={{ color: '#6750A4', fontSize: 28 }} />
                      </Box>
                      <Box sx={{ flex: 1 }}>
                        <Typography variant="h6" sx={{ mb: 0.5, color: '#21005D' }}>
                          {env.name}
                        </Typography>
                        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.25, flexWrap: 'wrap' }}>
                          <Chip
                            label={getStatusText(displayStatus)}
                            size="small"
                            sx={{
                              bgcolor: statusColor.bg,
                              color: statusColor.color,
                              fontWeight: 500,
                            }}
                          />
                          {env.isDefault && (
                            <Chip
                              label="默认"
                              size="small"
                              sx={{
                                bgcolor: '#D0F8CE',
                                color: '#115E59',
                                fontWeight: 600,
                              }}
                            />
                          )}
                        </Stack>
                        {env.reconnectState === 'reconnecting' && (
                          <Typography variant="caption" sx={{ display: 'block', mt: 0.5, color: '#ED6C02' }}>
                            已重连 {formatDuration(reconnectDurationSeconds)}
                          </Typography>
                        )}
                        {reconnectPolling && env.reconnectState === 'reconnecting' && (
                          <Typography variant="caption" sx={{ display: 'block', mt: 0.25, color: '#757575' }}>
                            状态每 3 秒自动刷新
                          </Typography>
                        )}
                        {env.reconnectState === 'dead' && (
                          <Typography variant="caption" sx={{ display: 'block', mt: 0.5, color: '#B3261E' }}>
                            自动重连已停止，请点击强制重连
                          </Typography>
                        )}
                      </Box>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                        <Tooltip title={env.isDefault ? '当前默认环境' : '设为默认环境'}>
                          <span>
                            <IconButton
                              size="small"
                              sx={{
                                color: env.isDefault ? '#0B6B61' : '#6750A4',
                              }}
                              onClick={() => handleSetDefault(env.id)}
                              disabled={env.isDefault || settingDefault[env.id]}
                            >
                              {settingDefault[env.id] ? (
                                <CircularProgress size={18} sx={{ color: '#6750A4' }} />
                              ) : (
                                env.isDefault ? <PushPin fontSize="small" /> : <PushPinOutlined fontSize="small" />
                              )}
                            </IconButton>
                          </span>
                        </Tooltip>

                        <IconButton
                          size="small"
                          sx={{
                            color: deleting[env.id] ? '#B3261E' : 'text.secondary',
                          }}
                          onClick={() => handleDelete(env.id)}
                          disabled={deleting[env.id]}
                        >
                          {deleting[env.id] ? (
                            <CircularProgress size={20} sx={{ color: '#B3261E' }} />
                          ) : (
                            <Delete />
                          )}
                        </IconButton>
                      </Box>
                    </Box>

                    <Stack spacing={1} sx={{ mb: 2 }}>
                      <Typography variant="body2" color="text.secondary" sx={{ wordBreak: 'break-all' }}>
                        主机: {env.host}:{env.port}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        用户: {env.username}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        认证: {env.authType === 'password' ? '密码' : '密钥'}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        创建时间: {new Date(env.createdAt).toLocaleDateString('zh-CN')}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        最后活跃: {env.lastActiveAt ? new Date(env.lastActiveAt).toLocaleString('zh-CN') : '暂无'}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        最后检查: {env.lastCheckAt ? new Date(env.lastCheckAt).toLocaleString('zh-CN') : '暂无'}
                      </Typography>
                    </Stack>

                    <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                      <Tooltip title="健康检查">
                        <Button
                          variant="outlined"
                          onClick={() => handleHealthCheck(env.id)}
                          disabled={checkingStatus[env.id]}
                          sx={{
                            borderRadius: 2,
                            borderColor: '#6750A4',
                            color: '#6750A4',
                            minWidth: 40,
                            width: 40,
                            height: 40,
                            p: 0,
                            flexShrink: 0,
                          }}
                        >
                          {checkingStatus[env.id] ? (
                            <CircularProgress size={20} sx={{ color: '#6750A4' }} />
                          ) : (
                            <Refresh fontSize="small" />
                          )}
                        </Button>
                      </Tooltip>

                      <Button
                        variant="contained"
                        fullWidth
                        onClick={() => handleForceReconnect(env.id)}
                        disabled={reconnecting[env.id]}
                        sx={{
                          borderRadius: 2,
                          background: 'linear-gradient(135deg, #6750A4 0%, #21005D 100%)',
                          whiteSpace: 'nowrap',
                          '&:hover': {
                            background: 'linear-gradient(135deg, #7B61B5 0%, #3A1860 100%)',
                          },
                          height: 40,
                          '&.Mui-disabled': {
                            background: 'linear-gradient(135deg, #6750A4 0%, #21005D 100%)',
                            color: 'white',
                            opacity: 0.7,
                          },
                        }}
                      >
                        {reconnecting[env.id] ? (
                          <CircularProgress size={20} sx={{ color: 'white' }} />
                        ) : (
                          '强制重连'
                        )}
                      </Button>
                    </Box>

                    <Box
                      sx={{
                        mt: 1.5,
                        pt: 1,
                        borderTop: '1px solid',
                        borderColor: 'rgba(103, 80, 164, 0.18)',
                      }}
                    >
                      <Button
                        variant="text"
                        startIcon={<Language fontSize="small" />}
                        onClick={() => handleOpenMappingDialog(env)}
                        sx={{
                          color: '#6750A4',
                          justifyContent: 'flex-start',
                          textTransform: 'none',
                        }}
                      >
                        映射管理
                      </Button>
                    </Box>
                </CardContent>
              </Card>
            )
          })}
        </Box>
      )}

      {/* 创建对话框 */}
      <Dialog open={openDialog} onClose={handleCloseDialog} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ color: '#21005D' }}>新建 SSH 环境</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label="名称"
              fullWidth
              required
              value={formData.name}
              onChange={(e) => handleFormChange('name', e.target.value)}
              placeholder="例如：开发服务器"
            />
            <TextField
              label="主机地址"
              fullWidth
              required
              value={formData.host}
              onChange={(e) => handleFormChange('host', e.target.value)}
              placeholder="例如：192.168.1.100"
            />
            <TextField
              label="端口"
              fullWidth
              type="number"
              value={formData.port}
              onChange={(e) => handleFormChange('port', parseInt(e.target.value))}
            />
            <TextField
              label="用户名"
              fullWidth
              required
              value={formData.username}
              onChange={(e) => handleFormChange('username', e.target.value)}
              placeholder="例如：root"
            />
            <FormControl fullWidth>
              <InputLabel>认证方式</InputLabel>
              <Select
                value={formData.authType}
                label="认证方式"
                onChange={(e) => handleFormChange('authType', e.target.value)}
              >
                <MenuItem value="password">密码</MenuItem>
                <MenuItem value="key">SSH 密钥</MenuItem>
              </Select>
            </FormControl>
            <TextField
              label={formData.authType === 'password' ? '密码' : 'SSH 私钥'}
              fullWidth
              required
              type={formData.authType === 'password' ? 'password' : 'text'}
              multiline={formData.authType === 'key'}
              rows={formData.authType === 'key' ? 4 : 1}
              value={formData.authValue}
              onChange={(e) => handleFormChange('authValue', e.target.value)}
              placeholder={
                formData.authType === 'password'
                  ? '输入密码'
                  : '-----BEGIN OPENSSH PRIVATE KEY-----\n...'
              }
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button
            onClick={handleCloseDialog}
            sx={{ color: '#6750A4' }}
          >
            取消
          </Button>
          <Button
            variant="contained"
            onClick={handleSubmit}
            disabled={submitting}
            sx={{
              borderRadius: 20,
              background: 'linear-gradient(135deg, #6750A4 0%, #21005D 100%)',
              '&:hover': {
                background: 'linear-gradient(135deg, #7B61B5 0%, #3A1860 100%)',
              },
            }}
          >
            {submitting ? <CircularProgress size={24} sx={{ color: 'white' }} /> : '创建'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={mappingDialogOpen} onClose={handleCloseMappingDialog} maxWidth="md" fullWidth>
        <DialogTitle sx={{ color: '#21005D' }}>
          {mappingEnv ? `${mappingEnv.name} - 访问映射` : '访问映射'}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Box
              sx={{
                p: 2,
                borderRadius: 2,
                border: '1px solid',
                borderColor: 'divider',
                bgcolor: 'background.paper',
              }}
            >
              <Typography variant="subtitle2" sx={{ color: '#21005D', mb: 1 }}>
                新建映射
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'center' }}>
                <TextField
                  label="四级标签（可选）"
                  placeholder="例如 preview"
                  value={mappingFormData.label}
                  onChange={(e) => setMappingFormData((prev) => ({ ...prev, label: e.target.value.toLowerCase() }))}
                  fullWidth
                />
                <TextField
                  label="端口"
                  type="number"
                  value={mappingFormData.targetPort}
                  onChange={(e) => setMappingFormData((prev) => ({ ...prev, targetPort: Number(e.target.value || 0) }))}
                  sx={{ width: { xs: '100%', sm: 140 } }}
                />
                <Button
                  variant="contained"
                  onClick={handleCreateMapping}
                  disabled={mappingSubmitting || !mappingEnv}
                  sx={{
                    minWidth: 96,
                    height: 56,
                    background: 'linear-gradient(135deg, #6750A4 0%, #21005D 100%)',
                    '&:hover': {
                      background: 'linear-gradient(135deg, #7B61B5 0%, #3A1860 100%)',
                    },
                  }}
                >
                  {mappingSubmitting ? <CircularProgress size={18} sx={{ color: 'white' }} /> : '创建'}
                </Button>
              </Stack>
            </Box>

            {mappingLoading ? (
              <Box sx={{ py: 3, display: 'flex', justifyContent: 'center' }}>
                <CircularProgress sx={{ color: '#6750A4' }} />
              </Box>
            ) : mappingList.length === 0 ? (
              <Alert severity="info">暂无访问映射，创建后即可通过四级域名访问。</Alert>
            ) : (
              <Stack spacing={1.5}>
                <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button
                    variant="outlined"
                    startIcon={mappingCheckingAll ? undefined : <Refresh fontSize="small" />}
                    onClick={handleRefreshAllMappingsHealth}
                    disabled={mappingCheckingAll || !mappingEnv}
                    sx={{
                      color: '#6750A4',
                      borderColor: '#6750A4',
                    }}
                  >
                    {mappingCheckingAll ? (
                      <CircularProgress size={16} sx={{ color: '#6750A4' }} />
                    ) : (
                      '刷新健康状态'
                    )}
                  </Button>
                </Box>
                {mappingList.map((mapping) => (
                  <Box
                    key={mapping.id}
                    sx={{
                      p: 1.5,
                      borderRadius: 2,
                      border: '1px solid',
                      borderColor: 'divider',
                      display: 'flex',
                      flexDirection: { xs: 'column', sm: 'row' },
                      justifyContent: 'space-between',
                      alignItems: { xs: 'stretch', sm: 'center' },
                      gap: 1,
                    }}
                  >
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Typography
                        variant="body2"
                        sx={{ color: '#21005D', fontWeight: 500, wordBreak: 'break-all' }}
                      >
                        {mapping.domain}
                      </Typography>
                      <Stack
                        direction="row"
                        spacing={1}
                        alignItems="center"
                        sx={{ mt: 0.5, flexWrap: 'wrap', rowGap: 0.5 }}
                      >
                        <Typography variant="caption" color="text.secondary">
                          端口 {mapping.targetPort}
                        </Typography>
                        <Chip
                          size="small"
                          label={getStatusText(mapping.status)}
                          sx={{
                            height: 20,
                            fontSize: 11,
                            bgcolor: getStatusColor(mapping.status).bg,
                            color: getStatusColor(mapping.status).color,
                            fontWeight: 500,
                          }}
                        />
                      </Stack>
                    </Box>
                    <Stack
                      direction="row"
                      spacing={0.5}
                      sx={{
                        justifyContent: { xs: 'flex-end', sm: 'flex-start' },
                        pt: { xs: 0.5, sm: 0 },
                        borderTop: { xs: '1px dashed rgba(103, 80, 164, 0.2)', sm: 'none' },
                      }}
                    >
                      <IconButton
                        size="small"
                        onClick={() => handleRefreshMappingHealth(mapping.id)}
                        disabled={mappingChecking[mapping.id]}
                      >
                        {mappingChecking[mapping.id] ? (
                          <CircularProgress size={16} sx={{ color: '#6750A4' }} />
                        ) : (
                          <Refresh fontSize="small" />
                        )}
                      </IconButton>
                      <IconButton size="small" onClick={() => handleCopyMappingUrl(mapping.url)}>
                        <ContentCopy fontSize="small" />
                      </IconButton>
                      <IconButton size="small" onClick={() => window.open(mapping.url, '_blank', 'noopener,noreferrer')}>
                        <OpenInNew fontSize="small" />
                      </IconButton>
                      <IconButton
                        size="small"
                        color="error"
                        onClick={() => handleDeleteMapping(mapping.id)}
                        disabled={mappingDeleting[mapping.id]}
                      >
                        {mappingDeleting[mapping.id] ? (
                          <CircularProgress size={16} sx={{ color: '#B3261E' }} />
                        ) : (
                          <Delete fontSize="small" />
                        )}
                      </IconButton>
                    </Stack>
                  </Box>
                ))}
              </Stack>
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={handleCloseMappingDialog} sx={{ color: '#6750A4' }}>
            关闭
          </Button>
        </DialogActions>
      </Dialog>

      {/* 提示消息 */}
      <Snackbar
        open={snackbar.open}
        autoHideDuration={4000}
        onClose={handleCloseSnackbar}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert
          onClose={handleCloseSnackbar}
          severity={snackbar.severity}
          sx={{ width: '100%' }}
        >
          {snackbar.message}
        </Alert>
      </Snackbar>
    </Box>
  )
}

export default SandboxPage
