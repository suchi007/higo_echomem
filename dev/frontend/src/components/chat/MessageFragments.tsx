/**
 * MessageFragments 组件
 * 统一渲染器：根据消息角色选择渲染 UserMessageBlock 或 AssistantMessageBlock
 */

import { memo } from 'react'
import { Box } from '@mui/material'
import type { DisplayMessage } from '../../types/message'
import { UserMessageBlock } from './UserMessageBlock'
import { AssistantMessageBlock } from './AssistantMessageBlock'
import { MessageActionBar } from './MessageActionBar'

interface MessageFragmentsProps {
  /** 消息对象 */
  message: DisplayMessage
  /** 默认是否展开（传递给 AssistantMessageBlock） */
  defaultExpanded?: boolean
  /** 折叠信号（传递给 AssistantMessageBlock） */
  foldSignal?: number
  /** 是否启用 Markdown 渲染 */
  renderMarkdown?: boolean
}

export const MessageFragments = memo(function MessageFragments({
  message,
  defaultExpanded = true,
  foldSignal = 0,
  renderMarkdown = true,
}: MessageFragmentsProps) {
  if (message.role === 'user') {
    const firstFragment = message.fragments[0]
    const content = firstFragment && firstFragment.type === 'content' ? firstFragment.content : ''
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
        <UserMessageBlock
          content={content}
          timestamp={message.timestamp}
        />
        <MessageActionBar message={message} />
      </Box>
    )
  }
  
  if (message.role === 'assistant') {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', width: '100%', minWidth: 0 }}>
        <AssistantMessageBlock
          fragments={message.fragments}
          messageId={message.id}
          isStreaming={Boolean(message.isStreaming)}
          defaultExpanded={defaultExpanded}
          foldSignal={foldSignal}
          renderMarkdown={renderMarkdown}
        />
        <MessageActionBar message={message} />
      </Box>
    )
  }
  
  return null
})

export default MessageFragments
