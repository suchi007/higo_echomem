import { Box, type BoxProps } from '@mui/material'
import type { SxProps, Theme } from '@mui/material/styles'
import remarkGfm from 'remark-gfm'
import 'katex/dist/katex.min.css'
import { math } from '@streamdown/math'
import { mermaid } from '@streamdown/mermaid'
import { Streamdown } from 'streamdown'
import type { PluggableList } from 'unified'

export function markdownRendererSx(theme: Theme): SxProps<Theme> {
  return {
    wordBreak: 'break-word',
    '& table': {
      width: '100%',
      borderCollapse: 'separate',
      borderSpacing: 0,
      margin: '12px 0',
      backgroundColor: theme.palette.background.paper,
      border: `1px solid ${theme.palette.divider}`,
      borderRadius: '12px',
      overflow: 'hidden',
      fontSize: '0.875rem',
      lineHeight: 1.5,
    },
    '& thead th': {
      backgroundColor: '#F3EDF7',
      color: theme.palette.text.primary,
      fontWeight: 600,
      textAlign: 'left',
      borderBottom: `1px solid ${theme.palette.divider}`,
    },
    '& tbody tr': {
      backgroundColor: theme.palette.background.paper,
      transition: 'background-color 160ms ease',
    },
    '& tbody tr:nth-of-type(even)': {
      backgroundColor: '#FBF8FD',
    },
    '& tbody tr:hover': {
      backgroundColor: '#F5EFFA',
    },
    '& th, & td': {
      padding: '10px 12px',
      borderBottom: `1px solid ${theme.palette.divider}`,
      verticalAlign: 'top',
    },
    '& tbody tr:last-of-type td': {
      borderBottom: 'none',
    },
    '& a, & [data-streamdown="link"]': {
      color: theme.palette.primary.main,
      textDecoration: 'underline',
      textUnderlineOffset: '2px',
      cursor: 'pointer',
    },
    '& a:hover, & [data-streamdown="link"]:hover': {
      color: theme.palette.primary.dark,
    },
    '& .font-semibold': {
      fontWeight: 600,
    },
    '& [data-streamdown="code-block"]': {
      margin: '12px 0',
      border: `1px solid ${theme.palette.divider}`,
      borderRadius: '14px',
      backgroundColor: '#F8F4FB',
      overflow: 'hidden',
    },
    '& [data-streamdown="mermaid-block"]': {
      margin: '12px 0',
      border: `1px solid ${theme.palette.divider}`,
      borderRadius: '14px',
      backgroundColor: '#F8F4FB',
      overflow: 'hidden',
      padding: 0,
    },
    '& [data-streamdown="code-block-header"]': {
      minHeight: '36px',
      padding: '0 12px',
      display: 'flex',
      alignItems: 'center',
      borderBottom: `1px solid ${theme.palette.divider}`,
      backgroundColor: '#F1EBF6',
      color: theme.palette.text.secondary,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
      fontSize: '0.75rem',
      lineHeight: 1,
    },
    '& [data-streamdown="mermaid-block"] > div:first-of-type': {
      minHeight: '36px',
      padding: '0 12px',
      display: 'flex',
      alignItems: 'center',
      borderBottom: `1px solid ${theme.palette.divider}`,
      backgroundColor: '#F1EBF6',
      color: theme.palette.text.secondary,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
      fontSize: '0.75rem',
      lineHeight: 1,
    },
    '& [data-streamdown="mermaid-block"] [data-streamdown="mermaid"]': {
      backgroundColor: 'transparent',
      border: 'none',
      borderRadius: 0,
      overflow: 'hidden',
      touchAction: 'pan-y',
      pointerEvents: 'none',
    },
    '& [data-streamdown="mermaid-block"] [data-streamdown="mermaid"] *': {
      pointerEvents: 'none',
    },
    '& [data-streamdown="mermaid-block"] [data-streamdown="mermaid"] > div': {
      overflow: 'hidden',
      borderRadius: '10px',
      padding: '12px 14px',
    },
    '& [data-streamdown="mermaid-block"] [data-streamdown="mermaid"] svg': {
      width: '100%',
      maxWidth: '100%',
      height: 'auto',
    },
    '& [data-streamdown="code-block-body"]': {
      border: 'none',
      backgroundColor: 'transparent',
      padding: '12px 14px',
      overflowX: 'auto',
      overflowY: 'hidden',
      WebkitOverflowScrolling: 'touch',
      wordBreak: 'normal',
      overflowWrap: 'normal',
    },
    '& [data-streamdown="code-block-body"] pre': {
      margin: 0,
      backgroundColor: 'transparent',
      whiteSpace: 'pre',
      minWidth: 'max-content',
      wordBreak: 'normal',
      overflowWrap: 'normal',
    },
    '& [data-streamdown="code-block-body"] code': {
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
      fontSize: '0.85rem',
      lineHeight: 1.65,
      display: 'block',
      whiteSpace: 'pre',
      wordBreak: 'normal',
      overflowWrap: 'normal',
    },
    '& [data-streamdown="code-block-body"] code span': {
      whiteSpace: 'pre',
      wordBreak: 'normal',
      overflowWrap: 'normal',
    },
    '& [data-streamdown="code-block-body"] code > span': {
      display: 'block',
      whiteSpace: 'pre',
    },
    '& [data-streamdown="inline-code"]': {
      border: `1px solid ${theme.palette.divider}`,
      backgroundColor: '#F5F0F8',
      color: theme.palette.text.primary,
      borderRadius: '6px',
      padding: '1px 6px',
      fontSize: '0.82em',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
    },
  }
}

interface MarkdownRendererProps {
  content: string
  isStreaming?: boolean
  streamKey?: string | number
  containerRef?: BoxProps['ref']
  onClickCapture?: BoxProps['onClickCapture']
  onWheelCapture?: BoxProps['onWheelCapture']
  sx?: SxProps<Theme>
}

export function MarkdownRenderer({
  content,
  isStreaming = false,
  streamKey,
  containerRef,
  onClickCapture,
  onWheelCapture,
  sx,
}: MarkdownRendererProps) {
  const streamdownMode: 'streaming' | 'static' = isStreaming ? 'streaming' : 'static'
  const remarkPlugins: PluggableList = [[remarkGfm, { singleTilde: false }]]
  const mergedSx: SxProps<Theme> = [
    (theme: Theme) => markdownRendererSx(theme),
    ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
  ]

  return (
    <Box
      ref={containerRef}
      onClickCapture={onClickCapture}
      onWheelCapture={onWheelCapture}
      sx={mergedSx}
    >
      <Streamdown
        key={streamKey}
        mode={streamdownMode}
        isAnimating={isStreaming}
        remarkPlugins={remarkPlugins}
        skipHtml
        controls={false}
        linkSafety={{ enabled: false }}
        plugins={{ mermaid, math }}
      >
        {content}
      </Streamdown>
    </Box>
  )
}
