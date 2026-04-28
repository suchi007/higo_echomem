/**
 * AssistantMessageBlock 组件
 * 用于显示 AI 助手消息（包含 reasoning/content/tool fragments）
 * 
 * 布局规则：
 * - 所有连续的 reasoning + tool 统一合并为"思考过程"卡片
 * - 所有连续的 content 合并显示（非卡片）
 * - 只有 content 才会分隔思考过程卡片
 */

import { memo, useState, useEffect, useMemo } from 'react'
import { Box, Typography } from '@mui/material'
import type { MessageFragment } from '../../types/message'
import { ContentBlock } from './ContentBlock'
import { ToolCard } from '../ToolCard'

interface AssistantMessageBlockProps {
  /** 消息片段数组 */
  fragments: MessageFragment[]
  /** 消息 ID（用于展开状态管理） */
  messageId?: string
  /** 消息是否仍在流式输出 */
  isStreaming?: boolean
  /** 默认是否展开（构造函数指定初始状态） */
  defaultExpanded?: boolean
  /** 折叠信号 - 外层需要通知折叠时改变这个值 */
  foldSignal?: number
  /** 是否启用 Markdown 渲染 */
  renderMarkdown?: boolean
}

interface FragmentGroup {
  type: 'thinking' | 'content'
  fragments: MessageFragment[]
}

function hasVisibleContent(fragment: MessageFragment): boolean {
  return fragment.type === 'content' && fragment.content.trim().length > 0
}

function sameFragmentRefs(left: MessageFragment[], right: MessageFragment[]): boolean {
  if (left.length !== right.length) {
    return false
  }
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false
    }
  }
  return true
}

const ThinkingGroup = memo(function ThinkingGroup({
  groupKey,
  groupIndex,
  fragments,
  isExpanded,
  onToggle,
}: {
  groupKey: string
  groupIndex: number
  fragments: MessageFragment[]
  isExpanded: boolean
  onToggle: (groupKey: string) => void
}) {
  if (!isExpanded) {
    return (
      <Box sx={{ mb: 1 }}>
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
          onClick={() => onToggle(groupKey)}
        >
          查看思考过程
        </Typography>
      </Box>
    )
  }

  return (
    <Box sx={{ mb: 1 }}>
      <Box
        sx={{
          p: 2,
          backgroundColor: 'rgba(0, 0, 0, 0.02)',
          borderRadius: 1,
          boxSizing: 'border-box',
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
            onClick={() => onToggle(groupKey)}
          >
            收起
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, boxSizing: 'border-box' }}>
          {fragments.map((fragment, idx) => {
            if (fragment.type === 'reasoning') {
              return (
                <Typography
                  key={`thinking-${groupIndex}-${idx}`}
                  variant="body2"
                  sx={{
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    color: 'text.secondary',
                    fontSize: '0.8rem',
                  }}
                >
                  {fragment.content}
                </Typography>
              )
            }
            if (fragment.type === 'tool') {
              return (
                <Box key={`thinking-${groupIndex}-${idx}`} sx={{ width: '100%', maxWidth: '100%', overflow: 'hidden', boxSizing: 'border-box' }}>
                  <ToolCard tool={fragment.tool} />
                </Box>
              )
            }
            return null
          })}
        </Box>
      </Box>
    </Box>
  )
}, (prev, next) => {
  return prev.groupKey === next.groupKey
    && prev.groupIndex === next.groupIndex
    && prev.isExpanded === next.isExpanded
    && sameFragmentRefs(prev.fragments, next.fragments)
})

const ContentGroup = memo(function ContentGroup({
  groupKey,
  groupIndex,
  fragments,
  isStreaming,
  renderMarkdown,
}: {
  groupKey: string
  groupIndex: number
  fragments: MessageFragment[]
  isStreaming: boolean
  renderMarkdown: boolean
}) {
  return (
    <Box key={groupKey} sx={{ mb: 1 }}>
      {fragments.map((fragment, idx) => (
        fragment.type === 'content' ? (
          <ContentBlock
            key={`content-${groupIndex}-${idx}`}
            content={fragment.content}
            isStreaming={isStreaming && fragment.completed !== true}
            renderMarkdown={renderMarkdown}
          />
        ) : null
      ))}
    </Box>
  )
}, (prev, next) => {
  return prev.groupKey === next.groupKey
    && prev.groupIndex === next.groupIndex
    && prev.isStreaming === next.isStreaming
    && prev.renderMarkdown === next.renderMarkdown
    && sameFragmentRefs(prev.fragments, next.fragments)
})

export function AssistantMessageBlock({
  fragments,
  messageId = '',
  isStreaming = false,
  defaultExpanded = true,
  foldSignal = 0,
  renderMarkdown = true,
}: AssistantMessageBlockProps) {
  // 内部状态管理：每个消息块自己维护展开状态
  // 使用 Map 存储每个 group 的展开状态，key 为 groupId
  const [expandedGroups, setExpandedGroups] = useState<Map<string, boolean>>(new Map())

  const handleToggleGroup = (groupKey: string) => {
    setExpandedGroups((prev) => {
      const next = new Map(prev)
      next.set(groupKey, !next.get(groupKey))
      return next
    })
  }

  // 初始化：使用 defaultExpanded 设置初始状态
  useEffect(() => {
    if (fragments.length > 0) {
      // 每次 defaultExpanded 变化时，重新初始化所有组的状态
      // 这样可以确保切换 session 或消息状态变化时，卡片能正确折叠/展开
      const initialMap = new Map<string, boolean>()
      fragments.forEach((_, idx) => {
        const groupKey = `${messageId}-group-${idx}`
        initialMap.set(groupKey, defaultExpanded)
      })
      setExpandedGroups(initialMap)
    }
  }, [messageId, defaultExpanded, fragments.length])

  // 监听 foldSignal 变化：当外层通知折叠时，折叠所有 thinking 组
  useEffect(() => {
    if (foldSignal > 0) {
      // 收到折叠信号，折叠所有 thinking 组
      setExpandedGroups((prev) => {
        const next = new Map(prev)
        fragments.forEach((fragment, idx) => {
          if (fragment.type !== 'content') {
            const groupKey = `${messageId}-group-${idx}`
            next.set(groupKey, false)
          }
        })
        return next
      })
    }
  }, [foldSignal, messageId, fragments])

  // 自动折叠：当 fragments 中出现 content 时，折叠紧邻的上一个 thinking 组
  useEffect(() => {
    if (fragments.length === 0) return

    // 只把有可见文本的 content 视为正文分隔符
    const firstContentIndex = fragments.findIndex((f) => hasVisibleContent(f))
    if (firstContentIndex === -1 || firstContentIndex === 0) return

    // 只折叠紧邻在 content 之前的那个 thinking 组
    const prevThinkingIndex = firstContentIndex - 1
    const groupKey = `${messageId}-group-${prevThinkingIndex}`
    
    setExpandedGroups((prev) => {
      const next = new Map(prev)
      next.set(groupKey, false)
      return next
    })
  }, [fragments.length, messageId]) // 只在 fragments 长度变化时检查

  // 按顺序分组：连续的 (reasoning|tool) 合并为"思考过程"，连续的 content 合并为"正文"
  // 每组：{ type: 'thinking' | 'content', fragments: MessageFragment[] }
  const groups = useMemo(() => {
    const nextGroups: FragmentGroup[] = []
    let currentGroup: FragmentGroup | null = null

    for (const fragment of fragments) {
      if (fragment.type === 'content' && !hasVisibleContent(fragment)) {
        // 空正文片段不应切断思考过程，直接跳过
        continue
      }

      const fragmentType = fragment.type === 'content' ? 'content' : 'thinking'

      if (currentGroup && currentGroup.type === fragmentType) {
        currentGroup.fragments.push(fragment)
      } else {
        currentGroup = {
          type: fragmentType,
          fragments: [fragment],
        }
        nextGroups.push(currentGroup)
      }
    }

    return nextGroups
  }, [fragments])

  // 防御性检查：正常情况下 fragments 不应该为空（sectionsToFragments 会确保创建空 fragment）
  if (!fragments || fragments.length === 0) {
    return null
  }

  return (
    <Box sx={{ display: 'block', width: '100%', maxWidth: '100%' }}>
      <Box sx={{ width: '100%', maxWidth: '100%', boxSizing: 'border-box' }}>
        {groups.map((group, groupIndex) => {
          // 每个组使用唯一的 key：messageId-groupIndex
          const groupKey = `${messageId}-group-${groupIndex}`
          const isExpanded = expandedGroups.get(groupKey) ?? false

          // 思考过程卡片（包含 reasoning 和 tool）
          if (group.type === 'thinking') {
            return (
              <ThinkingGroup
                key={groupKey}
                groupKey={groupKey}
                groupIndex={groupIndex}
                fragments={group.fragments}
                isExpanded={isExpanded}
                onToggle={handleToggleGroup}
              />
            )
          }

          // 正文内容（非卡片，直接显示）
          if (group.type === 'content') {
            return (
              <ContentGroup
                key={groupKey}
                groupKey={groupKey}
                groupIndex={groupIndex}
                fragments={group.fragments}
                isStreaming={isStreaming}
                renderMarkdown={renderMarkdown}
              />
            )
          }

          return null
        })}
      </Box>
    </Box>
  )
}

export default memo(AssistantMessageBlock)
