import { getTeamLogoSource } from '../config'

const API_KEY = import.meta.env.VITE_THESPORTSDB_KEY || '123'
const MEXICO_TIME_ZONE = 'America/Mexico_City'

type ScheduleEvent = {
  idEvent?: string
  strHomeTeam?: string
  strAwayTeam?: string
  strSport?: string
  strLeague?: string
  strTimestamp?: string | null
  dateEvent?: string | null
  strTime?: string | null
  strStatus?: string | null
  strPostponed?: string | null
}

export type MatchSchedule = {
  id: string
  date: string
  time: string
  league: string
  startsAt: number
}

function normalize(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ')
}

// Names used by the provider can differ from the names shown in our catalog.
const SEARCH_NAMES: Record<string, string> = {
  'club america': 'America', america: 'America',
  chivas: 'Guadalajara', 'cd guadalajara': 'Guadalajara',
  'atletico de san luis': 'Atletico San Luis', 'atl. san luis': 'Atletico San Luis',
  juarez: 'FC Juarez', 'club leon': 'Leon', 'mazatlan fc': 'Mazatlan',
  pumas: 'Pumas UNAM', 'unam pumas': 'Pumas UNAM', 'u.n.a.m.': 'Pumas UNAM',
  tigres: 'Tigres UANL', 'uanl tigres': 'Tigres UANL',
  'club tijuana': 'Tijuana', 'atlas fc': 'Atlas',
}

function searchName(team: string) {
  return SEARCH_NAMES[normalize(team)] ?? team.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

function sameTeam(first: string, second: string) {
  if (normalize(searchName(first)) === normalize(searchName(second))) return true
  const logo = getTeamLogoSource(first)
  return Boolean(logo && logo === getTeamLogoSource(second))
}

export function mexicoScheduleTime(event: Pick<ScheduleEvent, 'strTimestamp' | 'dateEvent' | 'strTime'>) {
  const isoPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/i
  let timestamp = event.strTimestamp?.trim() ?? ''
  if (!isoPattern.test(timestamp)) {
    // A missing time is unknown, never an assumed midnight.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(event.dateEvent ?? '')
      || !/^\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})?$/i.test(event.strTime ?? '')) return null
    timestamp = `${event.dateEvent}T${event.strTime}`
  }
  // TheSportsDB's timezone-less event timestamps are UTC.
  if (!/(Z|[+-]\d{2}:\d{2})$/i.test(timestamp)) timestamp += 'Z'
  const startsAt = Date.parse(timestamp)
  if (!Number.isFinite(startsAt)) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: MEXICO_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(startsAt)
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? ''
  return { date: `${part('year')}-${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}`, startsAt }
}

export async function findMatchSchedules(home: string, away: string, signal: AbortSignal, now = Date.now()): Promise<MatchSchedule[]> {
  if (!home.trim() || !away.trim() || sameTeam(home, away)) {
    throw new Error('Ingresa dos equipos distintos para buscar el partido.')
  }
  const queries = [...new Set([
    `${searchName(home)} vs ${searchName(away)}`,
    `${home.trim()} vs ${away.trim()}`,
  ])]
  for (const query of queries) {
    const params = new URLSearchParams({ e: query.replace(/\s+/g, '_') })
    const response = await fetch(`https://www.thesportsdb.com/api/v1/json/${API_KEY}/searchevents.php?${params}`, { signal })
    if (!response.ok) {
      if (response.status === 429) throw new Error('Se alcanzó el límite de búsquedas. Espera un minuto e inténtalo de nuevo.')
      throw new Error('No se pudo consultar el horario. Inténtalo de nuevo o ingrésalo manualmente.')
    }
    const payload = await response.json() as { event?: ScheduleEvent[] | null; events?: ScheduleEvent[] | null }
    const events = payload.event ?? payload.events ?? []
    if (!Array.isArray(events)) throw new Error('El proveedor devolvió una respuesta inválida. Puedes ingresar el horario manualmente.')
    const matches = new Map<string, MatchSchedule>()
    for (const event of events) {
      if (!event || !event.strHomeTeam || !event.strAwayTeam
        || (event.strSport && event.strSport !== 'Soccer')
        || !sameTeam(event.strHomeTeam, home) || !sameTeam(event.strAwayTeam, away)
        || /^(yes|true)$/i.test(event.strPostponed ?? '')
        || /^(FT|AET|PEN|Match Finished|Postponed|Cancelled|Canceled|Abandoned)$/i.test(event.strStatus ?? '')) continue
      const schedule = mexicoScheduleTime(event)
      if (!schedule || schedule.startsAt < now) continue
      const id = event.idEvent ?? `${event.strHomeTeam}|${event.strAwayTeam}|${schedule.startsAt}`
      matches.set(id, { ...schedule, id, league: event.strLeague ?? '' })
    }
    if (matches.size) return [...matches.values()].sort((first, second) => first.startsAt - second.startsAt)
  }
  return []
}
