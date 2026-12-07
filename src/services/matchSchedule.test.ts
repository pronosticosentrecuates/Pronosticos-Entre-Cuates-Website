import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findMatchSchedules, mexicoScheduleTime } from './matchSchedule'

const now = Date.parse('2026-12-07T18:00:00Z')
const fixture = {
  idEvent: '1', strHomeTeam: 'América', strAwayTeam: 'Toluca', strSport: 'Soccer',
  strLeague: 'Liga MX', strTimestamp: '2026-12-08T02:30:00', strStatus: 'Not Started',
}
const fetchMock = vi.fn()
const signal = new AbortController().signal
const response = (event: unknown) => ({ ok: true, json: async () => ({ event }) })

describe('horarios de Ciudad de México', () => {
  it.each(['2026-12-08T02:30:00', '2026-12-08T02:30:00Z', '2026-12-08T02:30:00.000Z', '2026-12-07T20:30:00-06:00'])('convierte %s y conserva el día local correcto', (strTimestamp) => {
    expect(mexicoScheduleTime({ strTimestamp })).toEqual({
      date: '2026-12-07', time: '20:30', startsAt: Date.parse('2026-12-08T02:30:00Z'),
    })
  })

  it('convierte medianoche como 00:00 y funciona también en verano', () => {
    expect(mexicoScheduleTime({ dateEvent: '2027-07-02', strTime: '06:00:00' }))
      .toMatchObject({ date: '2027-07-02', time: '00:00' })
  })

  it.each([
    {}, { dateEvent: '2026-12-08' }, { dateEvent: '2026-12-08', strTime: 'TBD' },
    { strTimestamp: '2026-13-08T02:00:00' },
  ])('no inventa horarios faltantes o inválidos: %j', (event) => {
    expect(mexicoScheduleTime(event)).toBeNull()
  })
})

describe('búsqueda de próximos partidos', () => {
  beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock) })
  afterEach(() => vi.unstubAllGlobals())

  it('usa el contrato event de TheSportsDB, el nombre de búsqueda y la señal de cancelación', async () => {
    fetchMock.mockResolvedValue(response([fixture]))
    const results = await findMatchSchedules('América', 'Toluca', signal, now)
    const [url, options] = fetchMock.mock.calls[0]
    expect(new URL(url).searchParams.get('e')).toBe('America_vs_Toluca')
    expect(options.signal).toBe(signal)
    expect(results).toEqual([{
      id: '1', date: '2026-12-07', time: '20:30', league: 'Liga MX',
      startsAt: Date.parse('2026-12-08T02:30:00Z'),
    }])
  })

  it('reconoce alias del catálogo sin aceptar equipos distintos', async () => {
    fetchMock.mockResolvedValue(response([
      { ...fixture, strHomeTeam: 'CD Guadalajara', strAwayTeam: 'Tigres UANL' },
      { ...fixture, idEvent: '2', strHomeTeam: 'Guadalajara de Qaqachaca', strAwayTeam: 'Tigres UANL' },
    ]))
    expect((await findMatchSchedules('Chivas', 'Tigres', signal, now)).map((item) => item.id)).toEqual(['1'])
  })

  it('descarta rivales distintos, localía invertida, otro deporte y equipos femeniles', async () => {
    fetchMock.mockResolvedValue(response([
      { ...fixture, strAwayTeam: 'Atlas' },
      { ...fixture, strHomeTeam: 'Toluca', strAwayTeam: 'América' },
      { ...fixture, strSport: 'Basketball' },
      { ...fixture, strHomeTeam: 'América Women' },
    ]))
    expect(await findMatchSchedules('América', 'Toluca', signal, now)).toEqual([])
  })

  it('descarta partidos pasados, terminados, aplazados y sin horario confirmado', async () => {
    fetchMock.mockResolvedValue(response([
      { ...fixture, strTimestamp: '2026-11-01T03:10:00' },
      { ...fixture, strStatus: 'FT' },
      { ...fixture, strStatus: 'Postponed' },
      { ...fixture, strStatus: 'Cancelled' },
      { ...fixture, strPostponed: 'yes' },
      { ...fixture, strTimestamp: null, dateEvent: '2026-12-08', strTime: null },
    ]))
    expect(await findMatchSchedules('América', 'Toluca', signal, now)).toEqual([])
  })

  it('devuelve las opciones ordenadas y sin duplicados para que el usuario elija', async () => {
    fetchMock.mockResolvedValue(response([
      { ...fixture, idEvent: '2', strTimestamp: '2026-12-20T03:00:00Z' }, fixture, fixture,
    ]))
    expect((await findMatchSchedules('América', 'Toluca', signal, now)).map((item) => item.id)).toEqual(['1', '2'])
  })

  it('intenta el nombre original si el alias no devuelve un encuentro válido', async () => {
    fetchMock.mockResolvedValueOnce(response(null)).mockResolvedValueOnce(response([
      { ...fixture, strHomeTeam: 'Chivas' },
    ]))
    expect(await findMatchSchedules('Chivas', 'Toluca', signal, now)).toHaveLength(1)
    expect(fetchMock.mock.calls.map(([url]) => new URL(url).searchParams.get('e')))
      .toEqual(['Guadalajara_vs_Toluca', 'Chivas_vs_Toluca'])
  })

  it('maneja un resultado vacío sin repetir consultas idénticas', async () => {
    fetchMock.mockResolvedValue(response(null))
    expect(await findMatchSchedules('Arsenal', 'Chelsea', signal, now)).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([429, 500])('informa un error HTTP %s sin devolver un horario', async (status) => {
    fetchMock.mockResolvedValue({ ok: false, status })
    await expect(findMatchSchedules('América', 'Toluca', signal, now)).rejects.toThrow(status === 429 ? 'límite' : 'No se pudo consultar')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('propaga los errores de red para permitir un reintento', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(findMatchSchedules('América', 'Toluca', signal, now)).rejects.toThrow('Failed to fetch')
  })

  it('rechaza datos de respuesta malformados', async () => {
    fetchMock.mockResolvedValue(response('invalid'))
    await expect(findMatchSchedules('América', 'Toluca', signal, now)).rejects.toThrow('respuesta inválida')
  })

  it.each([['', 'Toluca'], ['América', ''], ['Chivas', 'Guadalajara']])('valida los equipos antes de consultar: %s / %s', async (home, away) => {
    await expect(findMatchSchedules(home, away, signal, now)).rejects.toThrow('dos equipos distintos')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
