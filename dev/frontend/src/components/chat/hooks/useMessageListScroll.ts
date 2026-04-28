import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { DisplayMessage } from '../../../types/message'

interface UseMessageListScrollParams {
  messages: DisplayMessage[]
  streamingSeq: number | null
  trimSuppressionUntilRef?: React.MutableRefObject<number>
}

export function useMessageListScroll({ messages, streamingSeq, trimSuppressionUntilRef }: UseMessageListScrollParams) {
  const [showScrollButton, setShowScrollButton] = useState(false)

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const messagesContainerRef = useRef<HTMLDivElement>(null)
  const isAutoScrollRef = useRef(false)
  const hasInitialAutoScrollDoneRef = useRef(false)
  const preserveScrollOnPrependRef = useRef(false)
  const previousScrollMetricsRef = useRef<{ top: number; height: number } | null>(null)
  const lastShowScrollButtonRef = useRef<boolean>(false)
  const wasStreamingRef = useRef<boolean>(false)
  const lastScrollTopRef = useRef<number>(0)
  const lastDistanceToBottomRef = useRef<number>(0)

  const getButtonShowThreshold = useCallback((clientHeight: number) => {
    return Math.max(72, Math.floor(clientHeight * 0.18))
  }, [])

  const updateScrollButtonVisibility = useCallback((next: boolean) => {
    if (lastShowScrollButtonRef.current === next) {
      return
    }
    lastShowScrollButtonRef.current = next
    setShowScrollButton(next)
  }, [])

  const resetScrollState = useCallback(() => {
    isAutoScrollRef.current = false
    hasInitialAutoScrollDoneRef.current = false
    preserveScrollOnPrependRef.current = false
    previousScrollMetricsRef.current = null
    lastShowScrollButtonRef.current = false
    wasStreamingRef.current = false
    lastScrollTopRef.current = 0
    lastDistanceToBottomRef.current = 0
    setShowScrollButton(false)
  }, [])

  const scrollToBottomAuto = useCallback(() => {
    const container = messagesContainerRef.current
    if (container) {
      container.scrollTop = container.scrollHeight
      return
    }
    messagesEndRef.current?.scrollIntoView({ behavior: 'auto' })
  }, [])

  const scrollToBottomSmooth = useCallback(() => {
    const container = messagesContainerRef.current
    if (container) {
      container.scrollTo({
        top: container.scrollHeight,
        behavior: 'smooth',
      })

      // Keep smooth UX; only force-align if browser smooth scroll stalls.
      setTimeout(() => {
        const distanceToBottom = container.scrollHeight - container.scrollTop - container.clientHeight
        if (distanceToBottom > 8) {
          container.scrollTop = container.scrollHeight
        }
      }, 380)
      return
    }

    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [])

  const handleScrollToBottomClick = useCallback(() => {
    isAutoScrollRef.current = true
    updateScrollButtonVisibility(false)
    scrollToBottomSmooth()
  }, [scrollToBottomSmooth, updateScrollButtonVisibility])

  const syncToBottomNow = useCallback(() => {
    if (!isAutoScrollRef.current) {
      return
    }
    scrollToBottomAuto()
    updateScrollButtonVisibility(false)
  }, [scrollToBottomAuto, updateScrollButtonVisibility])

  useEffect(() => {
    const container = messagesContainerRef.current
    if (!container) return

    const FOLLOW_BOTTOM_THRESHOLD = 1
    const handleScroll = () => {
      const scrollTop = container.scrollTop
      const { scrollHeight, clientHeight } = container
      const distanceToBottom = scrollHeight - scrollTop - clientHeight
      const distanceDelta = distanceToBottom - lastDistanceToBottomRef.current
      const isMovingUp = scrollTop < lastScrollTopRef.current
      const wasAuto = isAutoScrollRef.current
      const inTrimSuppressionWindow = (trimSuppressionUntilRef?.current || 0) > Date.now()

      const shouldShowButton = distanceToBottom > getButtonShowThreshold(clientHeight)

      // If user moves upward and bottom distance increases even slightly, detach immediately.
      if (!inTrimSuppressionWindow && wasAuto && distanceToBottom > FOLLOW_BOTTOM_THRESHOLD && (isMovingUp || distanceDelta > 0)) {
        isAutoScrollRef.current = false
      } else if (distanceToBottom <= FOLLOW_BOTTOM_THRESHOLD) {
        isAutoScrollRef.current = true
      }

      lastScrollTopRef.current = scrollTop
      lastDistanceToBottomRef.current = distanceToBottom
      updateScrollButtonVisibility(shouldShowButton)
    }

    const { scrollTop, scrollHeight, clientHeight } = container
    const distanceToBottom = scrollHeight - scrollTop - clientHeight
    updateScrollButtonVisibility(distanceToBottom > getButtonShowThreshold(clientHeight))
    isAutoScrollRef.current = distanceToBottom <= FOLLOW_BOTTOM_THRESHOLD
    lastScrollTopRef.current = scrollTop
    lastDistanceToBottomRef.current = distanceToBottom

    container.addEventListener('scroll', handleScroll, { passive: true })

    return () => {
      container.removeEventListener('scroll', handleScroll)
    }
  }, [streamingSeq, getButtonShowThreshold, trimSuppressionUntilRef, updateScrollButtonVisibility])

  useLayoutEffect(() => {
    if (streamingSeq === null) {
      return
    }

    const container = messagesContainerRef.current
    if (!container) {
      return
    }

    const distanceToBottom = container.scrollHeight - container.scrollTop - container.clientHeight
    if (isAutoScrollRef.current || distanceToBottom <= 1) {
      isAutoScrollRef.current = true
      container.scrollTop = container.scrollHeight
      updateScrollButtonVisibility(false)
    }
  }, [streamingSeq, updateScrollButtonVisibility])

  useLayoutEffect(() => {
    if (streamingSeq !== null) {
      wasStreamingRef.current = true
      return
    }

    if (!wasStreamingRef.current) {
      return
    }

    wasStreamingRef.current = false

    if (isAutoScrollRef.current) {
      scrollToBottomAuto()
      updateScrollButtonVisibility(false)
    }
  }, [streamingSeq, scrollToBottomAuto, updateScrollButtonVisibility])

  useEffect(() => {
    if (streamingSeq === null || !isAutoScrollRef.current) {
      return
    }

    const container = messagesContainerRef.current
    if (!container || typeof ResizeObserver === 'undefined') {
      return
    }

    const resizeObserver = new ResizeObserver(() => {
      syncToBottomNow()
    })

    resizeObserver.observe(container)

    return () => {
      resizeObserver.disconnect()
    }
  }, [streamingSeq, syncToBottomNow])

  useEffect(() => {
    if (streamingSeq === null || !isAutoScrollRef.current) {
      return
    }

    const container = messagesContainerRef.current
    if (!container || typeof MutationObserver === 'undefined') {
      return
    }

    const observer = new MutationObserver(() => {
      syncToBottomNow()
    })

    observer.observe(container, {
      childList: true,
      subtree: true,
      characterData: true,
    })

    syncToBottomNow()

    return () => {
      observer.disconnect()
    }
  }, [streamingSeq, syncToBottomNow])

  useEffect(() => {
    if (streamingSeq === null || !isAutoScrollRef.current) {
      return
    }

    const viewport = window.visualViewport
    if (!viewport) {
      return
    }

    const handleViewportChange = () => {
      syncToBottomNow()
    }

    viewport.addEventListener('resize', handleViewportChange)
    viewport.addEventListener('scroll', handleViewportChange)

    return () => {
      viewport.removeEventListener('resize', handleViewportChange)
      viewport.removeEventListener('scroll', handleViewportChange)
    }
  }, [streamingSeq, syncToBottomNow])

  useLayoutEffect(() => {
    const container = messagesContainerRef.current
    if (!container || !messagesEndRef.current) return

    if (preserveScrollOnPrependRef.current && previousScrollMetricsRef.current) {
      const previous = previousScrollMetricsRef.current
      preserveScrollOnPrependRef.current = false
      previousScrollMetricsRef.current = null

      const heightDelta = container.scrollHeight - previous.height
      container.scrollTop = previous.top + Math.max(heightDelta, 0)

      const distanceToBottom = container.scrollHeight - container.scrollTop - container.clientHeight
      updateScrollButtonVisibility(distanceToBottom > getButtonShowThreshold(container.clientHeight))
      return
    }

    if (!hasInitialAutoScrollDoneRef.current && messages.length > 0) {
      isAutoScrollRef.current = true
      hasInitialAutoScrollDoneRef.current = true
      scrollToBottomAuto()
      const distanceToBottom = container.scrollHeight - container.scrollTop - container.clientHeight
      updateScrollButtonVisibility(distanceToBottom > getButtonShowThreshold(container.clientHeight))
      updateScrollButtonVisibility(false)
      return
    }

    if (isAutoScrollRef.current) {
      scrollToBottomAuto()
      updateScrollButtonVisibility(false)
      return
    }

    const distanceToBottom = container.scrollHeight - container.scrollTop - container.clientHeight
    updateScrollButtonVisibility(distanceToBottom > getButtonShowThreshold(container.clientHeight))
  }, [messages, streamingSeq, getButtonShowThreshold, scrollToBottomAuto, updateScrollButtonVisibility])

  return {
    showScrollButton,
    messagesEndRef,
    messagesContainerRef,
    isAutoScrollRef,
    preserveScrollOnPrependRef,
    previousScrollMetricsRef,
    scrollToBottomAuto,
    scrollToBottomSmooth,
    handleScrollToBottomClick,
    resetScrollState,
  }
}
