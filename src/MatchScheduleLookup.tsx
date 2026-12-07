import { useEffect, useRef, useState } from 'react'
import { ButtonIcon } from './ButtonIcon'
import { findMatchSchedules, type MatchSchedule } from './services/matchSchedule'

export function MatchScheduleLookup({ home, away, disabled, onSelect }: {
  home: string
  away: string
  disabled: boolean
  onSelect: (schedule: MatchSchedule) => void
}) {
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [options, setOptions] = useState<MatchSchedule[]>([])
  const requestRef = useRef<AbortController | null>(null)

  // The parent keys this component by the teams, discarding obsolete searches.
  // Saving also aborts the lookup so a late response cannot change a saved form.
  useEffect(() => () => requestRef.current?.abort(), [disabled])

  const applySchedule = (schedule: MatchSchedule) => {
    onSelect(schedule)
    setOptions([])
    setMessage('Fecha y hora completadas en horario de Ciudad de México. Revisa los datos antes de guardar.')
  }

  const search = async () => {
    if (disabled || requestRef.current) return
    const controller = new AbortController()
    requestRef.current = controller
    setLoading(true)
    setMessage('')
    setOptions([])
    let timedOut = false
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort() }, 15000)
    try {
      const results = await findMatchSchedules(home, away, controller.signal)
      if (controller.signal.aborted) return
      if (results.length === 1) applySchedule(results[0])
      else if (results.length > 1) {
        setOptions(results)
        setMessage('Hay varios próximos encuentros. Elige el que deseas agregar.')
      } else {
        setMessage('No se encontró un próximo partido con horario confirmado para esos equipos en ese orden. La cobertura del proveedor puede ser limitada; puedes ingresar fecha y hora manualmente.')
      }
    } catch (error) {
      if (timedOut) setMessage('La búsqueda tardó demasiado. Inténtalo de nuevo o ingresa el horario manualmente.')
      else if (!controller.signal.aborted) setMessage(error instanceof Error && !(error instanceof TypeError)
        ? error.message : 'No se pudo conectar con el proveedor. Inténtalo de nuevo o ingresa el horario manualmente.')
    } finally {
      window.clearTimeout(timeout)
      if (requestRef.current === controller) {
        requestRef.current = null
        setLoading(false)
      }
    }
  }

  return (
    <div className="match-schedule-lookup modal-field-full">
      <button className="ca-btn" type="button" onClick={search}
        disabled={disabled || loading || !home.trim() || !away.trim()} aria-busy={loading} data-custom-icon="true">
        <ButtonIcon name="buscar" /> {loading ? 'Buscando…' : 'Buscar fecha y hora'}
      </button>
      <div className="mode-hint">Horario de Ciudad de México · TheSportsDB</div>
      <div className="mode-hint" role="status">{message}</div>
      {options.length > 0 ? (
        <label className="jornada-field">
          <span>Selecciona el encuentro</span>
          <select className="rp-input" value="" disabled={disabled} onChange={(event) => {
            const selected = options.find((option) => option.id === event.target.value)
            if (selected) applySchedule(selected)
          }}>
            <option value="">Elige fecha y hora</option>
            {options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.date.split('-').reverse().join('/')} · {option.time} CDMX{option.league ? ` · ${option.league}` : ''}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </div>
  )
}
