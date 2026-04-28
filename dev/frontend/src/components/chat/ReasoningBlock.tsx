/**
 * ReasoningBlock 组件
 * 用于显示 AI 的思考过程（reasoning_content）
 */

import { useState } from 'react'
import {
  Box,
  Typography,
} from '@mui/material'

interface ReasoningBlockProps {
  /** 思考内容 */
  content: string
  /** 是否展开 */
  isExpanded?: boolean
  /** 展开/收起切换回调 */
  onToggle?: () => void
}

export function ReasoningBlock({
  content,
  isExpanded = false,
  onToggle,
}: ReasoningBlockProps) {
  const [internalExpanded, setInternalExpanded] = useState(isExpanded)
  
  const expanded = onToggle !== undefined ? isExpanded : internalExpanded
  const handleToggle = onToggle || (() => setInternalExpanded(prev => !prev))

  return (
    <Box sx={{ mb: 1, maxWidth: '100%' }}>
      {expanded ? (
        <Box
          sx={{
            p: 1.5,
            backgroundColor: 'rgba(0, 0, 0, 0.02)',
            borderRadius: 1,
            maxWidth: '100%',
            overflow: 'hidden',
          }}
        >
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              mb: 1,
            }}
          >
            <Typography
              variant="caption"
              sx={{
                color: 'text.secondary',
                fontSize: '0.7rem',
              }}
            >
              思考过程
            </Typography>
            <Typography
              variant="caption"
              sx={{
                color: 'primary.main',
                fontSize: '0.7rem',
                cursor: 'pointer',
              }}
              onClick={handleToggle}
            >
              收起
            </Typography>
          </Box>
          <Typography
            variant="body2"
            sx={{
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              color: 'text.secondary',
              fontSize: '0.8rem',
            }}
          >
            {content}
          </Typography>
        </Box>
      ) : (
        <Typography
          variant="caption"
          sx={{
            color: 'primary.main',
            fontSize: '0.75rem',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: 0.5,
          }}
          onClick={handleToggle}
        >
          查看思考过程
        </Typography>
      )}
    </Box>
  )
}

export default ReasoningBlock
