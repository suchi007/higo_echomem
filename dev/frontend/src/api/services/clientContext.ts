import type { ClientContext } from '../types'

function toLocalIsoString(date: Date): string {
  const pad = (value: number): string => String(Math.trunc(Math.abs(value))).padStart(2, '0')
  const offsetMinutes = -date.getTimezoneOffset()
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const offsetHour = Math.trunc(Math.abs(offsetMinutes) / 60)
  const offsetMinute = Math.abs(offsetMinutes) % 60

  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`,
    `${sign}${pad(offsetHour)}:${pad(offsetMinute)}`,
  ].join('')
}

function getCurrentPosition(timeoutMs = 800): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation unavailable'))
      return
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: false,
      timeout: timeoutMs,
      maximumAge: 30000,
    })
  })
}

export async function collectClientContext(): Promise<ClientContext> {
  const now = new Date()
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone

  const context: ClientContext = {
    timezone: typeof timezone === 'string' && timezone.trim() ? timezone : undefined,
    localTimeIso: toLocalIsoString(now),
    utcOffsetMinutes: -now.getTimezoneOffset(),
    locale: navigator.language || undefined,
    languages: Array.isArray(navigator.languages) ? navigator.languages.slice(0, 10) : undefined,
  }

  if (!navigator.geolocation || !navigator.permissions) {
    return context
  }

  try {
    const permission = await navigator.permissions.query({ name: 'geolocation' as PermissionName })
    if (permission.state !== 'granted') {
      return context
    }

    const position = await getCurrentPosition(800)
    context.location = {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracyMeters: position.coords.accuracy,
      capturedAtIso: toLocalIsoString(new Date(position.timestamp)),
    }
  } catch {
    // 位置不可用时静默降级，不影响消息发送
  }

  return context
}
