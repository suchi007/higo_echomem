import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

export type InteractivePanelType = 'terminal' | 'upload' | 'custom'

export interface InteractivePanelState {
  id: string
  panelType: InteractivePanelType
  seq: number
  subSeq: number
  label: string
  isMinimized: boolean
  lastActivityAt: number | null
}

export interface InteractivePanelSource {
  id: string | null
  panelType: InteractivePanelType
  seq: number
  subSeq: number
  label: string
  active: boolean
  hasError?: boolean
  unreadSignal?: string | number | null
}

export function useInteractivePanelsRegistry(sources: InteractivePanelSource[]) {
  const [interactivePanels, setInteractivePanels] = useState<Map<string, InteractivePanelState>>(new Map())
  const previousUnreadSignalsRef = useRef<Map<string, string | number | null>>(new Map())

  const hasExpandedPanel = useCallback((panels: Map<string, InteractivePanelState>) => {
    for (const panel of panels.values()) {
      if (!panel.isMinimized) {
        return true
      }
    }
    return false
  }, [])

  const clearPanels = useCallback(() => {
    setInteractivePanels(new Map())
    previousUnreadSignalsRef.current.clear()
  }, [])

  const setPanelMinimized = useCallback((panelId: string, isMinimized: boolean) => {
    setInteractivePanels((prev) => {
      const panel = prev.get(panelId)
      if (!panel) {
        return prev
      }

      const next = new Map(prev)
      next.set(panelId, {
        ...panel,
        isMinimized,
      })
      return next
    })
  }, [])

  const expandPanel = useCallback((panelId: string) => {
    setInteractivePanels((prev) => {
      const panel = prev.get(panelId)
      if (!panel) {
        return prev
      }

      const next = new Map(prev)
      next.forEach((existingPanel, id) => {
        next.set(id, {
          ...existingPanel,
          isMinimized: id === panelId ? false : true,
        })
      })
      return next
    })
  }, [])

  useEffect(() => {
    const activeSources = sources.filter((source) => source.id && source.active)

    setInteractivePanels((prev) => {
      const next = new Map(prev)
      const activeIds = new Set(activeSources.map((source) => source.id as string))

      for (const id of next.keys()) {
        if (!activeIds.has(id)) {
          next.delete(id)
        }
      }

      for (const source of activeSources) {
        const id = source.id as string
        const existing = next.get(id)
        const defaultMinimized = existing?.isMinimized ?? hasExpandedPanel(next)
        next.set(id, {
          id,
          panelType: source.panelType,
          seq: source.seq,
          subSeq: source.subSeq,
          label: source.label,
          isMinimized: defaultMinimized,
          lastActivityAt: existing?.lastActivityAt ?? null,
        })
      }

      return next
    })
  }, [hasExpandedPanel, sources])

  useEffect(() => {
    for (const source of sources) {
      if (!source.id || !source.active || source.unreadSignal === undefined) {
        continue
      }

      const previous = previousUnreadSignalsRef.current.get(source.id)
      previousUnreadSignalsRef.current.set(source.id, source.unreadSignal)

      if (previous === undefined || previous === source.unreadSignal) {
        continue
      }

      setInteractivePanels((prev) => {
        const panel = prev.get(source.id as string)
        if (!panel || !panel.isMinimized) {
          return prev
        }

        const next = new Map(prev)
        next.set(source.id as string, {
          ...panel,
          lastActivityAt: Date.now(),
        })
        return next
      })
    }
  }, [sources])

  const isPanelMinimized = useCallback(
    (panelId: string | null) => {
      if (!panelId) {
        return false
      }

      const panel = interactivePanels.get(panelId)
      if (panel) {
        return panel.isMinimized === true
      }

      // For a brand-new panel id in the same render frame, avoid one-frame flash.
      // If another panel is already expanded, default this unknown panel to minimized.
      return hasExpandedPanel(interactivePanels)
    },
    [hasExpandedPanel, interactivePanels],
  )

  const panelLookup = useMemo(() => interactivePanels, [interactivePanels])

  return {
    interactivePanels: panelLookup,
    clearPanels,
    setPanelMinimized,
    expandPanel,
    isPanelMinimized,
  }
}
