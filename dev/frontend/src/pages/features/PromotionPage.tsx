import { useCallback, useEffect, useState } from 'react'
import {
  Alert,
  Box,
  Card,
  CircularProgress,
  Divider,
  IconButton,
  Stack,
  Typography,
} from '@mui/material'
import ContentCopy from '@mui/icons-material/ContentCopy'
import { ApiError, getMyInviteOverview, type InviteOverviewResponse, type InviteSlot } from '../../api'

function formatDate(iso?: string): string {
  if (!iso) {
    return '-'
  }

  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return '-'
  }
  return date.toLocaleString()
}

function getPlaceholderText(slot: InviteSlot): string {
  if (slot.availableAt) {
    return `邀请码刷新时间：${formatDate(slot.availableAt)}`
  }

  return slot.reason === 'empty' ? '等待系统自动补齐邀请码' : '等待邀请码额度恢复'
}

function PromotionPage() {
  const [loading, setLoading] = useState(true)
  const [overview, setOverview] = useState<InviteOverviewResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)

  const loadOverview = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const data = await getMyInviteOverview()
      setOverview(data)
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message)
      } else {
        setError('加载邀请码数据失败')
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  const fallbackCopy = useCallback((text: string): boolean => {
    try {
      const textarea = document.createElement('textarea')
      textarea.value = text
      textarea.setAttribute('readonly', '')
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      textarea.style.left = '-9999px'
      document.body.appendChild(textarea)
      textarea.focus()
      textarea.select()
      textarea.setSelectionRange(0, text.length)

      const copied = document.execCommand('copy')
      document.body.removeChild(textarea)
      return copied
    } catch {
      return false
    }
  }, [])

  const handleCopy = useCallback(async (code: string) => {
    const browserOrigin =
      typeof window !== 'undefined'
        ? window.location.origin
        : 'https://localhost'
    const registerUrl = `${browserOrigin}/register?inviteCode=${encodeURIComponent(code)}`
    const copyPayload = `邀请码：${code}\n注册链接：${registerUrl}`

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(copyPayload)
        setSuccessMessage(`邀请码和注册链接已复制`)
        return
      } catch {
        // Continue to fallback path.
      }
    }

    if (fallbackCopy(copyPayload)) {
      setSuccessMessage('邀请码和注册链接已复制')
      return
    }

    setError('复制失败，请手动复制邀请码')
  }, [fallbackCopy])

  return (
    <Box>
      <Stack spacing={2.5}>
        <Card sx={{ p: 3, borderRadius: 3 }} elevation={0}>
          <Box>
            <Typography variant="h6" sx={{ color: '#21005D', mb: 0.5 }}>
              分享与推广
            </Typography>
            <Typography variant="body2" color="text.secondary">
              邀请码槽位刷新时间为一天。每个邀请码 7 天有效。
            </Typography>
          </Box>
        </Card>

        {error && <Alert severity="error">{error}</Alert>}
        {successMessage && <Alert severity="success" onClose={() => setSuccessMessage(null)}>{successMessage}</Alert>}

        <Card sx={{ p: 2.5, borderRadius: 3 }} elevation={0}>
          <Typography variant="subtitle1" sx={{ mb: 1.5, fontWeight: 700 }}>
            邀请码槽位
          </Typography>

          {loading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
              <CircularProgress size={26} />
            </Box>
          ) : overview?.slots.length ? (
            <Stack spacing={1.5}>
              {overview.slots.map((slot) => {
                const item = slot.invite
                const isPlaceholder = !item
                return (
                  <Box
                    key={`${slot.kind}-${slot.slotIndex}-${item?.id ?? 'placeholder'}`}
                    sx={{
                      borderRadius: 3,
                      border: '1px solid',
                      borderColor: isPlaceholder ? 'rgba(0, 0, 0, 0.08)' : 'rgba(103, 80, 164, 0.18)',
                      bgcolor: isPlaceholder ? '#F7F7F8' : '#FFFFFF',
                      borderStyle: isPlaceholder ? 'dashed' : 'solid',
                      px: 2,
                      py: 1.75,
                    }}
                  >
                    <Stack
                      direction="row"
                      spacing={1.5}
                      alignItems="center"
                      justifyContent="space-between"
                    >
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography
                          sx={{
                            fontWeight: 700,
                            letterSpacing: item ? 1 : 0,
                            color: item ? 'text.primary' : 'text.secondary',
                            fontSize: item ? '1.05rem' : '0.98rem',
                            lineHeight: 1.2,
                            wordBreak: item ? 'break-all' : 'normal',
                          }}
                        >
                          {item?.code ?? '等待刷新'}
                        </Typography>
                        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.75, flexWrap: 'wrap' }}>
                          <Typography variant="caption" color="text.secondary">
                            {item ? `过期时间：${formatDate(item.expiresAt)}` : getPlaceholderText(slot)}
                          </Typography>
                        </Stack>
                      </Box>

                      {item ? (
                        <IconButton
                          size="small"
                          onClick={() => void handleCopy(item.code)}
                          sx={{ flexShrink: 0, alignSelf: 'center', color: '#6750A4' }}
                          aria-label="复制邀请码"
                        >
                          <ContentCopy fontSize="small" />
                        </IconButton>
                      ) : (
                        <Typography variant="caption" color="text.disabled" sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
                          系统自动补齐
                        </Typography>
                      )}
                    </Stack>
                  </Box>
                )
              })}
            </Stack>
          ) : (
            <Typography variant="body2" color="text.secondary">
              暂无邀请码槽位数据。
            </Typography>
          )}
        </Card>

        <Card sx={{ p: 2.5, borderRadius: 3 }} elevation={0}>
          <Typography variant="subtitle1" sx={{ mb: 1.5, fontWeight: 700 }}>
            最近历史
          </Typography>

          {loading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
              <CircularProgress size={26} />
            </Box>
          ) : overview?.recentHistory.length ? (
            <Stack divider={<Divider />}>
              {overview.recentHistory.map((item) => {
                const statusTime = item.status === 'used' ? formatDate(item.usedAt) : formatDate(item.expiresAt)
                return (
                  <Box key={item.id} sx={{ py: 1.5 }}>
                    <Typography sx={{ fontWeight: 600, letterSpacing: 1 }}>{item.code}</Typography>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ xs: 'flex-start', sm: 'center' }} sx={{ mt: 0.75 }}>
                      <Typography variant="caption" color="text.secondary">
                        {item.status === 'used' ? `使用时间：${statusTime}` : `失效时间：${statusTime}`}
                      </Typography>
                      {item.usedByUsername && (
                        <Typography variant="caption" color="text.secondary">
                          注册用户：{item.usedByUsername}
                        </Typography>
                      )}
                    </Stack>
                  </Box>
                )
              })}
            </Stack>
          ) : (
            <Typography variant="body2" color="text.secondary">
              暂无历史邀请码记录。
            </Typography>
          )}
        </Card>
      </Stack>
    </Box>
  )
}

export default PromotionPage
