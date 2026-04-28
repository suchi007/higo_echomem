import { useEffect } from 'react'

interface UseBeforeSessionSwitchParams {
  setIsSwitchingSession: React.Dispatch<React.SetStateAction<boolean>>
  setLoading: React.Dispatch<React.SetStateAction<boolean>>
  setError: React.Dispatch<React.SetStateAction<{ message: string; detail?: string } | null>>
}

export function useBeforeSessionSwitch({
  setIsSwitchingSession,
  setLoading,
  setError,
}: UseBeforeSessionSwitchParams) {
  useEffect(() => {
    const handleBeforeSwitch = () => {
      setIsSwitchingSession(true)
      setLoading(true)
      setError(null)
    }

    window.addEventListener('session:beforeSwitch', handleBeforeSwitch as EventListener)
    return () => {
      window.removeEventListener('session:beforeSwitch', handleBeforeSwitch as EventListener)
    }
  }, [setError, setIsSwitchingSession, setLoading])
}
