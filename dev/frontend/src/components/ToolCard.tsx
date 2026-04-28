/**
 * 工具调用卡片组件
 * 紧凑版用于思考区和正文区展示
 */

import { memo, useMemo, useState } from 'react'
import {
  Box,
  Paper,
  Typography,
  IconButton,
  Collapse,
  Stack,
  Alert,
} from '@mui/material'
import {
  Build as ToolIcon,
  ExpandMore as ExpandMoreIcon,
  CheckCircle as SuccessIcon,
  Error as ErrorIcon,
  Schedule as PendingIcon,
  PlayArrow as RunningIcon,
} from '@mui/icons-material'
import type { ToolExecution } from '../types/message'

interface ToolCardProps {
  tool: ToolExecution
  /** 卡片变体 */
  variant?: 'compact'
}

/**
 * 获取状态图标
 */
function StatusIcon({ status }: { status: ToolExecution['status'] }) {
  const iconProps = { fontSize: 'small' as const }
  
  switch (status) {
    case 'wait':
      return <PendingIcon {...iconProps} sx={{ color: 'text.secondary' }} />
    case 'running':
      return <RunningIcon {...iconProps} sx={{ color: 'info.main', animation: 'spin 1s linear infinite' }} />
    case 'completed':
      return <SuccessIcon {...iconProps} sx={{ color: 'success.main' }} />
    case 'error':
      return <ErrorIcon {...iconProps} sx={{ color: 'error.main' }} />
    default:
      return null
  }
}

/**
 * 格式化参数/结果显示
 */
function formatJSON(obj: unknown): string {
  try {
    return JSON.stringify(obj, null, 2)
  } catch {
    return String(obj)
  }
}

/**
 * 紧凑版工具卡片
 * 用于思考区和正文区内嵌展示
 */
function CompactToolCard({ tool }: { tool: ToolExecution }) {
  const [expanded, setExpanded] = useState(false)
  const title = tool.purposeReady ? (tool.purpose || tool.name) : tool.name
  const showMutedName = tool.purposeReady && title !== tool.name
  const formattedParameters = useMemo(() => {
    if (!tool.parameters) {
      return undefined
    }
    return formatJSON(tool.parameters)
  }, [tool.parameters])
  const formattedResult = useMemo(() => {
    if (!tool.result) {
      return undefined
    }
    return formatJSON(tool.result)
  }, [tool.result])

  return (
    <Box sx={{ display: 'block', my: 0.5, maxWidth: '100%', overflow: 'hidden' }}>
      {/* 折叠态 - 行内徽章 */}
      <Paper
        elevation={0}
        onClick={() => setExpanded(!expanded)}
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 1,
          px: 1.5,
          py: 0.5,
          borderRadius: 1.5,
          bgcolor: tool.error ? 'error.lighter' : 'action.hover',
          border: '1px solid',
          borderColor: tool.error ? 'error.light' : 'divider',
          cursor: 'pointer',
          transition: 'all 0.2s',
          '&:hover': {
            bgcolor: tool.error ? 'error.light' : 'action.selected',
            borderColor: tool.error ? 'error.main' : 'action.active',
          },
          maxWidth: '100%',
          overflow: 'hidden',
        }}
      >
        <StatusIcon status={tool.status} />
        <ToolIcon fontSize="small" sx={{ color: 'text.secondary', fontSize: 14 }} />
        <Typography
          variant="body2"
          sx={{
            fontSize: '0.8125rem',
            fontWeight: 500,
            whiteSpace: 'normal',
            wordBreak: 'break-word',
            lineHeight: 1.35,
            maxWidth: '100%',
            flex: '1 1 auto',
          }}
        >
          {title}
        </Typography>
        {tool.error && (
          <Typography
            variant="caption"
            sx={{
              color: 'error.main',
              fontSize: '0.75rem',
              ml: 1,
              fontWeight: 500,
            }}
          >
            ⚠ 错误
          </Typography>
        )}
        <ExpandMoreIcon
          fontSize="small"
          sx={{
            color: 'text.secondary',
            transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform 0.2s',
          }}
        />
      </Paper>

      {/* 展开态 - 融入思考区风格 */}
      <Collapse in={expanded} timeout={0} unmountOnExit>
        <Box
          sx={{
            mt: 1,
            p: 1.5,
            borderRadius: 1,
            bgcolor: 'rgba(0, 0, 0, 0.02)',
            border: '1px solid',
            borderColor: 'divider',
            width: '100%',
            maxWidth: '100%',
            boxSizing: 'border-box',
          }}
        >
          {/* 头部 - 简洁单行 */}
          <Stack
            direction="row"
            alignItems="flex-start"
            justifyContent="space-between"
            sx={{ mb: 1.5, minWidth: 0 }}
          >
            <Stack direction="row" alignItems="flex-start" spacing={1} sx={{ minWidth: 0, overflow: 'hidden' }}>
              <StatusIcon status={tool.status} />
              <Stack spacing={0.25} sx={{ minWidth: 0, flex: 1 }}>
                <Typography
                  variant="body2"
                  sx={{
                    fontWeight: 500,
                    whiteSpace: 'normal',
                    wordBreak: 'break-word',
                    lineHeight: 1.35,
                  }}
                >
                  {title}
                </Typography>
                <Stack direction="row" spacing={1} sx={{ minWidth: 0, flexWrap: 'wrap' }}>
                  {showMutedName && (
                    <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
                      {tool.name}
                    </Typography>
                  )}
                  {tool.duration && (
                    <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
                      {tool.duration}ms
                    </Typography>
                  )}
                </Stack>
              </Stack>
            </Stack>
            <IconButton
              size="small"
              onClick={() => setExpanded(false)}
              sx={{ p: 0.5, color: 'text.secondary' }}
            >
              <ExpandMoreIcon
                fontSize="small"
                sx={{ transform: 'rotate(180deg)' }}
              />
            </IconButton>
          </Stack>

          {/* 错误提示 - 仅在错误状态显示 */}
          {tool.error && (
            <Alert severity="error" sx={{ mb: 1.5 }}>
              {tool.error}
            </Alert>
          )}

          {/* 参数和结果 */}
          <Stack spacing={1.5} sx={{ width: '100%', maxWidth: '100%' }}>
            {/* 流式参数显示（JSON 不完整时） */}
            {tool.streamingArgs !== undefined && tool.parameters === undefined && (
              <Box sx={{ maxWidth: '100%' }}>
                <Typography
                  variant="caption"
                  sx={{
                    display: 'block',
                    mb: 0.5,
                    color: 'info.main',
                    fontSize: '0.6875rem',
                    textTransform: 'uppercase',
                    letterSpacing: '0.025em',
                  }}
                >
                  输入参数（生成中...）
                </Typography>
                <Box
                  component="pre"
                  sx={{
                    m: 0,
                    p: 1,
                    bgcolor: 'rgba(25, 118, 210, 0.04)',
                    borderRadius: 1,
                    fontSize: '0.75rem',
                    fontFamily: 'monospace',
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    wordBreak: 'break-word',
                    textAlign: 'left',
                    overflow: 'auto',
                    maxWidth: '100%',
                    maxHeight: 120,
                    border: '1px solid',
                    borderColor: 'info.light',
                    '&::-webkit-scrollbar': {
                      width: 4,
                      height: 4,
                    },
                    '&::-webkit-scrollbar-thumb': {
                      backgroundColor: 'grey.300',
                      borderRadius: 2,
                    },
                  }}
                >
                  {tool.streamingArgs}
                </Box>
              </Box>
            )}

            {/* 完整参数显示（JSON 解析成功后） */}
            {formattedParameters && (
              <Box sx={{ maxWidth: '100%' }}>
                <Typography
                  variant="caption"
                  sx={{
                    display: 'block',
                    mb: 0.5,
                    color: 'text.secondary',
                    fontSize: '0.6875rem',
                    textTransform: 'uppercase',
                    letterSpacing: '0.025em',
                  }}
                >
                  输入参数
                </Typography>
                <Box
                  component="pre"
                  sx={{
                    m: 0,
                    p: 1,
                    bgcolor: 'background.paper',
                    borderRadius: 1,
                    fontSize: '0.75rem',
                    fontFamily: 'monospace',
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    wordBreak: 'break-word',
                    textAlign: 'left',
                    overflow: 'auto',
                    maxWidth: '100%',
                    maxHeight: 120,
                    border: '1px solid',
                    borderColor: 'grey.200',
                    '&::-webkit-scrollbar': {
                      width: 4,
                      height: 4,
                    },
                    '&::-webkit-scrollbar-thumb': {
                      backgroundColor: 'grey.300',
                      borderRadius: 2,
                    },
                  }}
                >
                  {formattedParameters}
                </Box>
              </Box>
            )}
            {/* 流式输出（实时显示）*/}
            {tool.streamOutput && (
              <Box sx={{ maxWidth: '100%' }}>
                <Typography
                  variant="caption"
                  sx={{
                    display: 'block',
                    mb: 0.5,
                    color: 'info.main',
                    fontSize: '0.6875rem',
                    textTransform: 'uppercase',
                    letterSpacing: '0.025em',
                  }}
                >
                  实时输出
                </Typography>
                <Box
                  component="pre"
                  sx={{
                    m: 0,
                    p: 1,
                    bgcolor: 'rgba(25, 118, 210, 0.04)',
                    borderRadius: 1,
                    fontSize: '0.75rem',
                    fontFamily: 'monospace',
                    overflow: 'auto',
                    maxWidth: '100%',
                    maxHeight: 200,
                    border: '1px solid',
                    borderColor: 'info.light',
                    '&::-webkit-scrollbar': {
                      width: 4,
                      height: 4,
                    },
                    '&::-webkit-scrollbar-thumb': {
                      backgroundColor: 'grey.300',
                      borderRadius: 2,
                    },
                  }}
                >
                  {tool.streamOutput}
                </Box>
              </Box>
            )}

            {formattedResult && (
              <Box sx={{ maxWidth: '100%' }}>
                <Typography
                  variant="caption"
                  sx={{
                    display: 'block',
                    mb: 0.5,
                    color: 'text.secondary',
                    fontSize: '0.6875rem',
                    textTransform: 'uppercase',
                    letterSpacing: '0.025em',
                  }}
                >
                  返回结果
                </Typography>
                <Box
                  component="pre"
                  sx={{
                    m: 0,
                    p: 1,
                    bgcolor: 'background.paper',
                    borderRadius: 1,
                    fontSize: '0.75rem',
                    fontFamily: 'monospace',
                    overflow: 'auto',
                    maxWidth: '100%',
                    maxHeight: 180,
                    border: '1px solid',
                    borderColor: 'grey.200',
                    '&::-webkit-scrollbar': {
                      width: 4,
                      height: 4,
                    },
                    '&::-webkit-scrollbar-thumb': {
                      backgroundColor: 'grey.300',
                      borderRadius: 2,
                    },
                  }}
                >
                  {formattedResult}
                </Box>
              </Box>
            )}
          </Stack>
        </Box>
      </Collapse>
    </Box>
  )
}

/**
 * 工具卡片主组件
 */
export const ToolCard = memo(function ToolCard({ tool }: ToolCardProps) {
  return <CompactToolCard tool={tool} />
})

export default ToolCard
