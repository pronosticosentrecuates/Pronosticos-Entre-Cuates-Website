import { useState } from 'react'
import {
    type Match, type MatchSelection,
    type Modalidad,
    type PickOption
} from './data'
import { getTeamLogoSource } from './config'
import type { PaymentStatus, QuinielaStatus, SavedQuiniela } from './types'

export type AppView = 'home' | 'registro' | 'admin'
export type AdminTab = 'quinielas' | 'create' | 'jornadas'

export type ToastKind = 'success' | 'error' | 'info'

export type ToastState = {
  message: string
  kind: ToastKind
} | null

export const MODALIDADES: Modalidad[] = ['3 dobles', '5 dobles']
export const QUINIELAS_REFRESH_STORAGE_KEY = 'rrad-quinielas-refresh'
export function normalizePhone(value: string) {
  return value.replace(/\D/g, '')
}

export function isValidPhone(value: string) {
  return normalizePhone(value).length === 10
}

export function isValidName(value: string) {
  const normalized = value.trim()
  return normalized.length >= 2 && normalized.length <= 100 && !/\p{Cc}/u.test(normalized)
}

export function formatSelection(selection: MatchSelection) {
  return selection.seleccion.length > 0 ? selection.seleccion.join('/') : '—'
}

export function getStatusLabel(status: QuinielaStatus) {
  if (status === 'accepted') return 'Aceptada'
  if (status === 'cancelled') return 'Rechazada'
  return 'Pendiente'
}

export function getPaymentLabel(status?: PaymentStatus) {
  if (status === 'paid') return 'Pagada'
  if (status === 'refunded') return 'Reembolsada'
  return 'Pendiente'
}

export function getSelectionChipClass(selection: MatchSelection) {
  return selection.seleccion.length >= 2 ? 'multi' : selection.seleccion[0] || 'empty'
}

export function TeamLogo({ teamName, fallback, className }: { teamName: string; fallback: string; className: string }) {
  const [failed, setFailed] = useState(false)
  const logoSource = getTeamLogoSource(teamName)

  if (failed || !logoSource) {
    return <span className={`team-logo-emoji ${className}`}>{fallback}</span>
  }

  return (
    <img
      alt=""
      aria-hidden="true"
      className={className}
      loading="lazy"
      onError={() => setFailed(true)}
      referrerPolicy="no-referrer"
      src={logoSource}
    />
  )
}

export function getMatchOutcome(localScore: number | null, visitanteScore: number | null): PickOption | null {
  if (localScore === null || visitanteScore === null) {
    return null
  }

  if (localScore > visitanteScore) {
    return 'L'
  }

  if (localScore < visitanteScore) {
    return 'V'
  }

  return 'E'
}

export function countQuinielaPoints(quiniela: SavedQuiniela, matches: Match[]) {
  const matchesById = new Map(matches.map((match) => [match.id, match]))

  return quiniela.selecciones.reduce((points, selection) => {
    const match = matchesById.get(selection.partidoId)
    const outcome = match ? getMatchOutcome(match.localScore ?? null, match.visitanteScore ?? null) : null

    return outcome && selection.seleccion.includes(outcome) ? points + 1 : points
  }, 0)
}

export function parseMatchTime(value: string) {
  const localDateTime = value.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/)
  if (localDateTime) {
    return { date: localDateTime[1], time: localDateTime[2] }
  }

  const twelveHourTime = value.match(/(\d{1,2}):(\d{2})\s*(a\.?\s*m\.?|p\.?\s*m\.?)/i)
  if (twelveHourTime) {
    const period = twelveHourTime[3].toLowerCase().startsWith('p') ? 'pm' : 'am'
    let hour = Number.parseInt(twelveHourTime[1], 10)
    if (period === 'pm' && hour < 12) hour += 12
    if (period === 'am' && hour === 12) hour = 0
    return { date: '', time: `${hour.toString().padStart(2, '0')}:${twelveHourTime[2]}` }
  }

  const twentyFourHourTime = value.match(/\b(\d{2}):(\d{2})\b/)
  return { date: '', time: twentyFourHourTime ? `${twentyFourHourTime[1]}:${twentyFourHourTime[2]}` : '' }
}

export function formatMatchTime(value: string) {
  if (!value.trim() || value.trim().toUpperCase() === 'TBD') return 'Por Definir'

  const { date, time } = parseMatchTime(value)
  if (!date) {
    return value
  }

  const parsed = new Date(`${date}T${time || '00:00'}`)
  return parsed.toLocaleString('es-MX', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatPrizeLabel(amount: number | null | undefined, fallback: string) {
  if (!amount || amount <= 0) {
    return fallback
  }

  return `$${amount.toLocaleString('es-MX', {
    maximumFractionDigits: 2,
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
  })}`
}

export const renderTeamLogo = (teamName: string, fallback: string, className: string) => {
  return <TeamLogo className={className} fallback={fallback} teamName={teamName} />
}
