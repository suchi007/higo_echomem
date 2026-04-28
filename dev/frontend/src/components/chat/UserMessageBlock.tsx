/**
 * UserMessageBlock 组件
 * 用于显示用户消息
 */

import { Paper, Typography } from '@mui/material'

interface UserMessageBlockProps {
  /** 用户消息内容 */
  content: string
  /** 时间戳 */
  timestamp: number
}

export function UserMessageBlock({ content, timestamp }: UserMessageBlockProps) {
  return (
    <Paper
      elevation={0}
      sx={{
        p: 2,
        borderRadius: 3,
        backgroundColor: '#EADDFF',
        alignSelf: 'flex-end',
        maxWidth: '600px',
      }}
    >
      <Typography
        variant="body1"
        sx={{
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
        }}
      >
        {content}
      </Typography>
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ mt: 0.5, display: 'block' }}
      >
        {new Date(timestamp).toLocaleTimeString()}
      </Typography>
    </Paper>
  )
}

export default UserMessageBlock
