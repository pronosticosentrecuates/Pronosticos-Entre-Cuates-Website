import { createRefreshQueue } from './services/refreshQueue'
import { ButtonIcon } from './ButtonIcon'
import { MatchLegBadge } from './MatchLegBadge'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  countDobles,
  createEmptySelections,
  generateCombinations,
  generateRandomSelections,
  getCosto,
  getMaxDobles,
  toggleSelection,
  validateQuinielaCompleta,
  type Match,
  type MatchSelection,
  type Modalidad,
  type PickOption,
} from './data'
import { APP_CONFIG } from './config'
import {
  getSessionUser,
  loadApprovedQuinielas,
  loadJornadas,
  loadMatches,
  loadPublicDashboard,
  loadQuinielas,
  loadTournaments,
  lookupQuiniela,
  registerQuiniela,
} from './services/quinielas'
import type { Jornada, QuinielaStatus, SavedQuiniela, Tournament } from './types'
import { hasValidPrivateLookupFactor } from './security'
import { drawPdfMatchHeader, loadPdfTeamLogoDataUrls, sortPdfRowsByPoints } from './pdf'
import { getSupabase } from '../utils/supabase'
import {
  type AppView,
  type AdminTab,
  type ToastState,
  MODALIDADES,
  QUINIELAS_REFRESH_STORAGE_KEY,
  normalizePhone,
  isValidPhone,
  isValidName,
  formatSelection,
  getMatchOutcome,
  countQuinielaPoints,
  formatMatchTime,
  formatPrizeLabel,
  renderTeamLogo,
} from './shared'

const AdminPanel = lazy(() => import('./AdminPanel'))
const QUINIELAS_STORAGE_KEY = 'rrad-quinielas'
const NAVIGATION_STORAGE_KEY = 'rrad-navigation'
const WHATSAPP_PHONE_NUMBER = '523921282055'
const WHATSAPP_DESTINATION_URL = `https://wa.me/${WHATSAPP_PHONE_NUMBER}`
const FACEBOOK_PROFILE_URL = 'https://www.facebook.com/profile.php?id=61587124175139'
function readSavedNavigation(): { activeView: AppView; adminTab: AdminTab } {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(NAVIGATION_STORAGE_KEY) ?? 'null')
    return {
      activeView: saved?.activeView === 'registro' || saved?.activeView === 'admin' ? saved.activeView : 'home',
      adminTab: saved?.adminTab === 'create' || saved?.adminTab === 'jornadas' ? saved.adminTab : 'quinielas',
    }
  } catch {
    // Navigation still works if browser storage is unavailable or contains invalid data.
    return { activeView: 'home', adminTab: 'quinielas' }
  }
}

function App() {
  const [initialNavigation] = useState(readSavedNavigation)
  const [matches, setMatches] = useState<Match[]>([])
  const [adminMatches, setAdminMatches] = useState<Match[]>([])
  const [selecciones, setSelecciones] = useState<MatchSelection[]>([])
  const [quinielas, setQuinielas] = useState<SavedQuiniela[]>([])
  const [jornada, setJornada] = useState<Jornada | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [jornadas, setJornadas] = useState<Jornada[]>([])
  const [publicApprovedQuinielas, setPublicApprovedQuinielas] = useState<SavedQuiniela[]>([])
  const [draftQuinielas, setDraftQuinielas] = useState<SavedQuiniela[]>([])
  const [dataLoading, setDataLoading] = useState(true)
  const [dataError, setDataError] = useState('')
  const [sending, setSending] = useState(false)
  const [activeView, setActiveView] = useState<AppView>(initialNavigation.activeView)
  const [nombre, setNombre] = useState('')
  const [celular, setCelular] = useState('')
  const [modalidad, setModalidad] = useState<Modalidad>('3 dobles')
  const [navOpen, setNavOpen] = useState(false)
  const [adminAuthenticated, setAdminAuthenticated] = useState(false)
  const [adminEmail, setAdminEmail] = useState('')
  const [adminLoginEmail, setAdminLoginEmail] = useState('')
  const [adminTab, setAdminTab] = useState<AdminTab>(initialNavigation.adminTab)
  const [adminVisited, setAdminVisited] = useState(activeView === 'admin')
  const [approvedLoading, setApprovedLoading] = useState(true)
  const [rankingModalFilter, setRankingModalFilter] = useState<'all' | Modalidad>('all')
  const [rankingSortOrder, setRankingSortOrder] = useState<'desc' | 'asc'>('desc')
  const [lookupFolio, setLookupFolio] = useState('')
  const [lookupPhone, setLookupPhone] = useState('')
  const [lookupName, setLookupName] = useState('')
  const [lookupResults, setLookupResults] = useState<SavedQuiniela[]>([])
  const [lookupHasSearched, setLookupHasSearched] = useState(false)
  const [lookupMessage, setLookupMessage] = useState('')
  const [toast, setToast] = useState<ToastState>(null)
  const [noticeModal, setNoticeModal] = useState<string | null>(null)
  const nextId = useRef(1)
  const isJornadaOpenBySchedule = useCallback((item: Jornada | null | undefined) => {
    if (!item) return false
    const closedByDate = item.closeAt !== null && now >= new Date(item.closeAt).getTime()

    return item.status === 'open' && !closedByDate
  }, [now])
  useEffect(() => {
    try {
      window.sessionStorage.setItem(NAVIGATION_STORAGE_KEY, JSON.stringify({ activeView, adminTab }))
    } catch {
      // A storage restriction must not prevent users from changing sections.
    }
  }, [activeView, adminTab])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const highestId = quinielas.reduce((maxId, quiniela) => Math.max(maxId, quiniela.id), 0)
    nextId.current = Math.max(nextId.current, highestId + 1)
  }, [quinielas])

  // Public and admin data load independently; concurrent refreshes are coalesced.
  const refreshQuinielas = useMemo(() => createRefreshQueue(async () => {
    const refreshPublic = async () => {
      try {
        const dashboard = await loadPublicDashboard()
        setMatches(dashboard.matches)
        setJornada(dashboard.jornada)
        setDataLoading(false)
        setDataError('')
        const approved = dashboard.jornada?.id
          ? await loadApprovedQuinielas(dashboard.jornada.id).catch((error) => {
              console.error('Error cargando quinielas aprobadas publicas:', error)
              return [] as SavedQuiniela[]
            })
          : []
        setPublicApprovedQuinielas(approved)
        return { jornadaId: dashboard.jornada?.id, approved }
      } catch (error) {
        console.error('Error cargando datos publicos:', error)
        setDataError('No se pudo conectar con Supabase. No hay partidos locales de respaldo.')
        setDataLoading(false)
      } finally {
        setApprovedLoading(false)
      }
    }
    const refreshAdmin = async () => {
      try {
        const user = await getSessionUser()
        if (user?.app_metadata?.role !== 'admin') return
        setAdminAuthenticated(true)
        setAdminEmail(user.email ?? '')
        setAdminLoginEmail(user.email ?? '')
        // Keep the complete history for counts, exports and deletion safeguards.
        const [loaded] = await Promise.all([
          loadQuinielas().then((rows) => { setQuinielas(rows); return rows }),
          loadJornadas().then(setJornadas),
          loadMatches().then(setAdminMatches),
          loadTournaments().then(setTournaments),
        ])
        return loaded
      } catch (error) {
        console.error('Error cargando datos de admin:', error)
      }
    }
    const [publicData, adminData] = await Promise.all([refreshPublic(), refreshAdmin()])
    if (publicData && publicData.approved.length === 0 && adminData) {
      setPublicApprovedQuinielas(publicData.jornadaId
        ? adminData.filter((row) => row.status === 'accepted' && row.jornadaId === publicData.jornadaId)
        : [])
    }
  }), [])

  // Keep selections in sync with the current Supabase match ids.
  useEffect(() => {
    setSelecciones((current) => {
      const byMatchId = new Map(current.map((selection) => [selection.partidoId, selection]))
      return matches.map((match) => byMatchId.get(match.id) ?? { partidoId: match.id, seleccion: [] })
    })
  }, [matches])

  useEffect(() => {
    // Drafts belong only to the current home session. Remove data saved by older versions.
    window.localStorage.removeItem(QUINIELAS_STORAGE_KEY)
  }, [])

  useEffect(() => {
    let mounted = true
    queueMicrotask(() => {
      if (mounted) void refreshQuinielas()
    })
    return () => { mounted = false }
  }, [refreshQuinielas])

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === QUINIELAS_REFRESH_STORAGE_KEY) {
        void refreshQuinielas()
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void refreshQuinielas()
      }
    }

    window.addEventListener('storage', handleStorage)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      window.removeEventListener('storage', handleStorage)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [refreshQuinielas])

  useEffect(() => {
    const supabase = getSupabase()
    if (!supabase) return

    let refreshTimer: number | undefined
    const scheduleRefresh = () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined
        void refreshQuinielas()
      }, 300)
    }
    const channel = supabase
      .channel('quinielas-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'matches' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'jornadas' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quinielas' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'selections' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'combinations' }, scheduleRefresh)
      .subscribe()

    return () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      void supabase.removeChannel(channel)
    }
  }, [refreshQuinielas])

  useEffect(() => {
    if (!toast) {
      return
    }

    const timer = window.setTimeout(() => setToast(null), 3000)

    return () => window.clearTimeout(timer)
  }, [toast])

  const costoActual = getCosto(modalidad)
  const maxDobles = getMaxDobles(modalidad)
  const visibleQuinielas = draftQuinielas
  const publicMatches = matches.filter((match) => match.localScore === null || match.visitanteScore === null)
  const publicMatchIds = new Set(publicMatches.map((match) => match.id))
  const publicSelections = selecciones.filter((selection) => publicMatchIds.has(selection.partidoId))
  const doblesUsados = countDobles(publicSelections)
  const combinaciones = generateCombinations(publicSelections)
  const partidosCompletos = publicSelections.filter((selection) => selection.seleccion.length > 0).length
  const progresoCompleto = publicMatches.length > 0 && partidosCompletos === publicMatches.length
  const progresoPorcentaje = publicMatches.length > 0 ? (partidosCompletos / publicMatches.length) * 100 : 0
  const progresoRatio = publicMatches.length > 0 ? partidosCompletos / publicMatches.length : 0
  const progresoStyle = { '--progress-value': `${progresoPorcentaje}%`, '--progress-ratio': `${progresoRatio}` } as CSSProperties
  const nombreValido = isValidName(nombre)
  const celularValido = isValidPhone(celular)
  const jornadaAbiertaPorFecha = isJornadaOpenBySchedule(jornada)
  const jornadaPendientePorFecha = Boolean(jornada?.openAt && now < new Date(jornada.openAt).getTime() && jornada.status === 'draft')
  const jornadaCerradaPorFecha = Boolean(jornada?.closeAt && now >= new Date(jornada.closeAt).getTime())
  const registrosAbiertos = jornadaAbiertaPorFecha
  const puedeAgregar = registrosAbiertos && progresoCompleto && nombreValido && celularValido && doblesUsados === maxDobles
  const totalGuardado = draftQuinielas.reduce((sum, quiniela) => sum + quiniela.costo, 0)
  const jornadaTitle = jornada?.nombre ?? APP_CONFIG.edition
  const firstPrizeLabel = formatPrizeLabel(jornada?.firstPrize, APP_CONFIG.firstPrize)
  const secondPrizeLabel = formatPrizeLabel(jornada?.secondPrize, APP_CONFIG.secondPrize)
  const openJornadaId = registrosAbiertos ? jornada?.id ?? null : null
  const registroJornadaId = jornada?.status !== 'finished' ? jornada?.id ?? null : null
  const registroMatches = useMemo(
    () => registroJornadaId ? matches.filter((match) => match.jornadaId === registroJornadaId || (!match.jornadaId && jornada?.id === registroJornadaId)) : [],
    [jornada?.id, matches, registroJornadaId],
  )
  const registroQuinielas = useMemo(
    () => registroJornadaId ? publicApprovedQuinielas.filter((quiniela) => quiniela.jornadaId === registroJornadaId) : [],
    [publicApprovedQuinielas, registroJornadaId],
  )
  const registroPointTotals = registroQuinielas.map((quiniela) => countQuinielaPoints(quiniela, registroMatches))
  const registroMaxPoints = registroPointTotals.length > 0 ? Math.max(...registroPointTotals) : 0
  const registroFirstPlaceCount = registroPointTotals.filter((points) => points === registroMaxPoints).length
  const registroZeroPointsCount = registroPointTotals.filter((points) => points === 0).length
  const registroRankingRows = useMemo(() => {
    return registroQuinielas
      .map((quiniela) => ({
        quiniela,
        puntos: countQuinielaPoints(quiniela, registroMatches),
      }))
      .filter(({ quiniela }) => {
        const matchesModal = rankingModalFilter === 'all' || quiniela.modalidad === rankingModalFilter

        return matchesModal
      })
      .sort((a, b) => {
        if (registroMaxPoints === 0) {
          const newestFirst = new Date(b.quiniela.fechaRegistro).getTime() - new Date(a.quiniela.fechaRegistro).getTime()
          return newestFirst || b.quiniela.id - a.quiniela.id
        }

        const pointsOrder = rankingSortOrder === 'desc' ? b.puntos - a.puntos : a.puntos - b.puntos
        return pointsOrder || a.quiniela.nombre.localeCompare(b.quiniela.nombre) || a.quiniela.id - b.quiniela.id
      })
      .map(({ quiniela }) => quiniela)
  }, [registroMatches, registroMaxPoints, registroQuinielas, rankingModalFilter, rankingSortOrder])
  const handleSelection = (partidoId: number, option: PickOption) => {
    const result = toggleSelection(selecciones, partidoId, option, modalidad)

    if (result.blocked) {
      window.alert(result.blocked)
      return
    }

    setSelecciones(result.selecciones)
  }

  const handleModalidadChange = (nextModalidad: Modalidad) => {
    const nextMaxDobles = getMaxDobles(nextModalidad)

    if (doblesUsados > nextMaxDobles) {
      window.alert(`Tienes ${doblesUsados} dobles seleccionados. La modalidad ${nextModalidad} solo permite ${nextMaxDobles}. Reduce tus selecciones antes de cambiar.`)
      return
    }

    setModalidad(nextModalidad)
  }

  const limpiar = () => {
    setSelecciones((current) => current.map((selection) => (publicMatchIds.has(selection.partidoId) ? { ...selection, seleccion: [] } : selection)))
    setNombre('')
    setCelular('')
    setModalidad('3 dobles')
  }

  const aleatorio = () => {
    const randomSelections = generateRandomSelections(modalidad, publicMatches)
    const randomById = new Map(randomSelections.map((selection) => [selection.partidoId, selection]))

    setSelecciones((current) =>
      current.map((selection) => (publicMatchIds.has(selection.partidoId) ? randomById.get(selection.partidoId) ?? selection : selection)),
    )
  }

  const agregarQuiniela = () => {
    const cleanNombre = nombre.trim()
    const cleanCelular = normalizePhone(celular)

    if (!registrosAbiertos) {
      window.alert('Esta jornada esta cerrada')
      return
    }

    if (!cleanNombre) {
      window.alert('Por favor ingresa tu nombre.')
      return
    }

    if (!isValidPhone(celular)) {
      window.alert('Por favor ingresa un celular válido de 10 dígitos.')
      return
    }

    if (!validateQuinielaCompleta(publicSelections, publicMatches)) {
      window.alert('Debes seleccionar al menos una opción en todos los partidos.')
      return
    }

    if (doblesUsados !== maxDobles) {
      window.alert(`La modalidad ${modalidad} requiere exactamente ${maxDobles} dobles.`)
      return
    }

    const quiniela: SavedQuiniela = {
      id: nextId.current,
      jornadaId: jornada?.id,
      nombre: cleanNombre,
      celular: cleanCelular,
      modalidad,
      costo: costoActual,
      doblesUsados,
      selecciones: publicSelections.map((selection) => ({
        partidoId: selection.partidoId,
        seleccion: [...selection.seleccion],
      })),
      combinaciones: combinaciones.map((combination) => [...combination]),
      fechaRegistro: new Date().toISOString(),
      status: 'pending',
    }

    nextId.current += 1
    setDraftQuinielas((current) => [...current, quiniela])
    setSelecciones(createEmptySelections(matches))
  }

  const removeQuiniela = (id: number) => {
    setDraftQuinielas((current) => current.filter((quiniela) => quiniela.id !== id))
  }

  const openView = (view: AppView) => {
    setActiveView(view)
    setNavOpen(false)

    if (view === 'admin') {
      setAdminVisited(true)
      void refreshQuinielas()
    }
  }

  const sendWhatsApp = async () => {
    if (!registrosAbiertos) {
      window.alert('Esta jornada esta cerrada')
      return
    }

    if (draftQuinielas.length === 0 || sending) {
      setNoticeModal('Agrega al menos una quiniela antes de enviar.')
      return
    }

    let message = `QUINIELA ${APP_CONFIG.edition.toUpperCase()}\n\n`
    message += `Registros enviados: ${draftQuinielas.length}\n`
    message += `TOTAL: $${totalGuardado.toFixed(2)}`

    const whatsappWindow = window.open('', '_blank')
    const navigateToWhatsApp = (url: string) => {
      if (whatsappWindow && !whatsappWindow.closed) {
        whatsappWindow.location.href = url
      } else {
        window.location.href = url
      }
    }
    if (!whatsappWindow) {
      window.alert('Permite las ventanas emergentes para abrir WhatsApp en otra pestaña.')
      // WhatsApp will open in the current tab after the quinielas are registered.
    }
    if (whatsappWindow) {
      whatsappWindow.opener = null
      whatsappWindow.document.write('<p style="font-family:sans-serif;padding:24px">Registrando quinielas y preparando WhatsApp...</p>')
    }

    setSending(true)
    try {
      const registeredFolios: string[] = []

      for (const quiniela of draftQuinielas) {
        registeredFolios.push(await registerQuiniela(quiniela, 'pending'))
      }

      const quinielaPicks = draftQuinielas
        .map((quiniela) => quiniela.selecciones.map((selection) => selection.seleccion.join('')).join('-'))
        .join('\n')
      message += `\nFOLIOS: ${registeredFolios.join(', ')}\n${quinielaPicks}\nLos datos completos quedaron protegidos en el panel administrativo.`
      await refreshQuinielas()
      window.localStorage.setItem(QUINIELAS_REFRESH_STORAGE_KEY, JSON.stringify(registeredFolios))
      setDraftQuinielas([])
      navigateToWhatsApp(`${WHATSAPP_DESTINATION_URL}?text=${encodeURIComponent(message)}`)
    } catch (error) {
      if (whatsappWindow && !whatsappWindow.closed) {
        whatsappWindow.close()
      }
      console.error(error)
      const errorMessage = error instanceof Error ? error.message : 'No se pudieron registrar las quinielas. Intenta de nuevo.'
      setToast({
        message: errorMessage,
        kind: 'error',
      })
      window.alert(errorMessage)
    } finally {
      setSending(false)
    }
  }

  const handleLookup = async () => {
    setLookupMessage('')
    setLookupResults([])
    setLookupHasSearched(false)
    const cleanLookupPhone = normalizePhone(lookupPhone)
    if (!hasValidPrivateLookupFactor(lookupFolio, cleanLookupPhone, lookupName)) {
      setLookupMessage('Ingresa al menos un dato valido: folio, celular completo de 10 digitos o nombre registrado.')
      return
    }
    setLookupHasSearched(true)
    try {
      const result = await lookupQuiniela(lookupFolio.trim(), cleanLookupPhone, lookupName.trim())
      const jornadaResults = result.filter((quiniela) => !openJornadaId || quiniela.jornadaId === openJornadaId)
      setLookupResults(jornadaResults)
      setLookupMessage(jornadaResults.length > 0 ? '' : 'No encontramos quinielas con esos datos.')
    } catch (error) {
      console.error(error)
      setLookupMessage('No se pudo consultar la quiniela.')
    }
  }

  const clearLookupState = () => {
    setLookupMessage('')
    setLookupResults([])
    setLookupHasSearched(false)
  }

  const formatQuinielaStatus = (status: QuinielaStatus) => {
    if (status === 'accepted') return 'Aceptada'
    if (status === 'cancelled') return 'Rechazada'
    return 'Pendiente'
  }

  const escapePdfText = (value: string | number | null | undefined) => {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;')
  }

  const exportRegistroPdf = async () => {
    if (registroRankingRows.length === 0) {
      window.alert('No hay quinielas para exportar con los filtros actuales.')
      return
    }

    const pdfRankingRows = sortPdfRowsByPoints(
      registroRankingRows,
      (quiniela) => countQuinielaPoints(quiniela, registroMatches),
    )

    const tournamentName = jornada?.tournamentId ? tournaments.find((item) => item.id === jornada.tournamentId)?.nombre : ''
    const pdfTitle = jornadaTitle.toUpperCase()
    const pdfSubtitle = tournamentName ? `${tournamentName.toUpperCase()} - ${pdfTitle}` : pdfTitle

    try {
      const [{ jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ])
      const useLandscapePdf = registroMatches.length > 10
      const pdf = new jsPDF({
        orientation: useLandscapePdf ? 'landscape' : 'portrait',
        unit: 'pt',
        format: 'letter',
        compress: true,
        putOnlyUsedFonts: true,
      })


      const pageWidth = pdf.internal.pageSize.getWidth()
      const pageHeight = pdf.internal.pageSize.getHeight()
      const marginX = 16
      const tableWidth = pageWidth - marginX * 2
      const matchCount = Math.max(registroMatches.length, 1)
      const idColumnWidth = useLandscapePdf ? 66 : 70
      const nameColumnWidth = useLandscapePdf ? 122 : 112
      const pointsColumnWidth = 32
      const matchColumnWidth = Math.max(
        24,
        (tableWidth - idColumnWidth - nameColumnWidth - pointsColumnWidth) / matchCount,
      )
      const matchHeaders = registroMatches.map(() => '')
      const teamLogoDataUrls = await loadPdfTeamLogoDataUrls(registroMatches)
      const pointTotals = pdfRankingRows.map((quiniela) => countQuinielaPoints(quiniela, registroMatches))
      const maxPoints = pointTotals.length > 0 ? Math.max(...pointTotals) : 0
      const minPoints = pointTotals.length > 0 ? Math.min(...pointTotals) : 0
      const hasPointSpread = maxPoints > minPoints
      const body = pdfRankingRows.map((quiniela, rowIndex) => [
        String(quiniela.folio ?? quiniela.id),
        quiniela.nombre,
        ...registroMatches.map((match) => {
          const selection = quiniela.selecciones.find((item) => item.partidoId === match.id)
          return selection ? formatSelection(selection) : '-'
        }),
        String(pointTotals[rowIndex]),
      ])
      const columnStyles: Record<number, { cellWidth: number; halign?: 'left' | 'center' | 'right' }> = {
        0: { cellWidth: idColumnWidth, halign: 'center' },
        1: { cellWidth: nameColumnWidth, halign: 'left' },
      }

      registroMatches.forEach((_, index) => {
        columnStyles[index + 2] = { cellWidth: matchColumnWidth, halign: 'center' }
      })
      columnStyles[registroMatches.length + 2] = { cellWidth: pointsColumnWidth, halign: 'center' }

      try {
        const logoResponse = await fetch('/logo.png', { cache: 'force-cache' })
        if (logoResponse.ok) {
          const logoBlob = await logoResponse.blob()
          const logoDataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.addEventListener('load', () => resolve(String(reader.result)), { once: true })
            reader.addEventListener('error', () => reject(reader.error), { once: true })
            reader.readAsDataURL(logoBlob)
          })
          pdf.addImage(logoDataUrl, 'PNG', marginX, 7, 48, 48, undefined, 'FAST')
        }
      } catch (logoError) {
        console.warn('No se pudo agregar el logo al PDF.', logoError)
      }

      pdf.setTextColor(5, 5, 5)
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(7)
      pdf.text(`Personas en primer lugar: ${registroFirstPlaceCount}`, marginX, 62)
      pdf.text(`Personas con 0 aciertos: ${registroZeroPointsCount}`, marginX, 70)
      pdf.setTextColor(255, 16, 16)
      pdf.setFontSize(useLandscapePdf ? 18 : 16)
      pdf.text('PRONOSTICOS ENTRE CUATES', pageWidth / 2, 80, { align: 'center' })
      pdf.setFillColor(7, 0, 109)
      pdf.rect(marginX, 86, tableWidth, 19, 'F')
      pdf.setTextColor(255, 255, 255)
      pdf.setFontSize(useLandscapePdf ? 17 : 15)
      pdf.text('SUERTE A TODOS LOS PARTICIPANTES', pageWidth / 2, 100, { align: 'center' })
      pdf.setTextColor(5, 5, 5)
      pdf.setFontSize(12)
      pdf.text(`1° LUGAR ${firstPrizeLabel}  /  2° LUGAR ${secondPrizeLabel}`, pageWidth / 2, 118, { align: 'center' })
      pdf.setFillColor(7, 0, 109)
      pdf.rect(marginX, 124, tableWidth, 14, 'F')
      pdf.setTextColor(255, 255, 255)
      pdf.setFontSize(8)
      pdf.text(pdfSubtitle, pageWidth / 2, 134, { align: 'center' })

      autoTable(pdf, {
        startY: 138,
        margin: { top: 18, right: marginX, bottom: 24, left: marginX },
        head: [['ID', 'NOMBRE', ...matchHeaders, 'PTS']],
        body,
        showHead: 'everyPage',
        theme: 'grid',
        tableWidth,
        styles: {
          font: 'helvetica',
          fontSize: useLandscapePdf ? 6.5 : 6.2,
          fontStyle: 'bold',
          cellPadding: { top: 1.8, right: 1.2, bottom: 1.8, left: 1.2 },
          lineColor: [15, 15, 15],
          lineWidth: 0.35,
          textColor: [5, 5, 5],
          valign: 'middle',
          overflow: 'linebreak',
        },
        headStyles: {
          fillColor: [7, 0, 109],
          textColor: [255, 255, 255],
          fontSize: useLandscapePdf ? 5.8 : 5.4,
          fontStyle: 'bold',
          halign: 'center',
          valign: 'middle',
          minCellHeight: 24,
        },
        bodyStyles: {
          fillColor: [255, 255, 255],
          minCellHeight: 10,
        },
        alternateRowStyles: {
          fillColor: [247, 247, 247],
        },
        columnStyles,
        didParseCell: (data) => {
          if (data.section !== 'body') return
          const rowIndex = data.row.index
          const matchIndex = data.column.index - 2

          if (matchIndex >= 0 && matchIndex < registroMatches.length) {
            const quiniela = pdfRankingRows[rowIndex]
            const match = registroMatches[matchIndex]
            const selection = quiniela?.selecciones.find((item) => item.partidoId === match.id)
            const outcome = getMatchOutcome(match.localScore ?? null, match.visitanteScore ?? null)
            if (outcome && selection?.seleccion.includes(outcome)) {
              data.cell.styles.fillColor = [16, 214, 120]
            }
          }

          if (data.column.index === registroMatches.length + 2) {
            const points = pointTotals[rowIndex]
            data.cell.styles.fillColor = hasPointSpread && points === maxPoints
              ? [16, 214, 120]
              : hasPointSpread && points === minPoints
                ? [255, 77, 79]
                : [255, 242, 0]
            data.cell.styles.textColor = hasPointSpread && points === minPoints ? [255, 255, 255] : [0, 0, 0]
          }
        },
        didDrawCell: (data) => {
          if (data.section !== 'head') return
          const matchIndex = data.column.index - 2

          if (matchIndex >= 0 && matchIndex < registroMatches.length) {
            drawPdfMatchHeader(pdf, data.cell, registroMatches[matchIndex], teamLogoDataUrls)
          }
        },
      })

      /* Prueba */

      const pageCount = pdf.getNumberOfPages()
      for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
        pdf.setPage(pageNumber)
        pdf.setFont('helvetica', 'normal')
        pdf.setFontSize(7)
        pdf.setTextColor(45, 45, 45)
        pdf.text('Pronosticos Entre Cuates', marginX, pageHeight - 9)
        pdf.text(`Pagina ${pageNumber} de ${pageCount}`, pageWidth - marginX, pageHeight - 9, { align: 'right' })
      }

      const safeTitle = jornadaTitle
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase() || 'jornada'
      const pdfUrl = URL.createObjectURL(pdf.output('blob'))
      const downloadLink = document.createElement('a')
      downloadLink.href = pdfUrl
      downloadLink.download = `pronosticos-${safeTitle}.pdf`
      document.body.appendChild(downloadLink)
      downloadLink.click()
      downloadLink.remove()
      window.setTimeout(() => URL.revokeObjectURL(pdfUrl), 30_000)
      setToast({ message: 'PDF generado y descargado.', kind: 'success' })
      return
    } catch (directPdfError) {
      console.error('No se pudo generar el PDF directo; se usara el dialogo de impresion.', directPdfError)
    }

    const tableWrap = document.querySelector('.registro-card .registro-table-wrap')
    const clonedTableWrap = tableWrap?.cloneNode(true) as HTMLElement | null

    if (!clonedTableWrap) {
      window.alert('No se encontro la tabla para exportar.')
      return
    }

    const clonedTable = clonedTableWrap.querySelector('.registro-table') as HTMLTableElement | null

    if (!clonedTable) {
      window.alert('No se encontro la tabla para exportar.')
      return
    }

    clonedTable
      .querySelectorAll('.registro-mobile-title-row, .registro-mobile-match-stack-row, .registro-mobile-pick-head-row')
      .forEach((row) => row.remove())

    const clonedTableBody = clonedTable.tBodies.item(0)
    if (clonedTableBody) {
      const clonedRowsById = new Map(
        Array.from(clonedTableBody.querySelectorAll<HTMLTableRowElement>('tr[data-quiniela-id]'))
          .map((row) => [row.dataset.quinielaId, row]),
      )
      pdfRankingRows.forEach((quiniela) => {
        const row = clonedRowsById.get(String(quiniela.id))
        if (row) clonedTableBody.appendChild(row)
      })
    }

    const matchCount = Math.max(registroMatches.length, 1)
    const useLandscapePdf = registroMatches.length > 10
    const pdfOrientation = useLandscapePdf ? 'landscape' : 'portrait'
    const pdfContentWidth = useLandscapePdf ? '10.64in' : '8.14in'
    const idColumnWidth = useLandscapePdf ? 9 : 11
    const nameColumnWidth = useLandscapePdf ? 18 : 20
    const pointsColumnWidth = useLandscapePdf ? 5 : 6
    const matchesWidth = 100 - idColumnWidth - nameColumnWidth - pointsColumnWidth
    const matchColumnWidth = matchesWidth / matchCount
    const colgroup = document.createElement('colgroup')
    const addPdfColumn = (className: string, width: number) => {
      const column = document.createElement('col')
      column.className = className
      column.style.width = `${width}%`
      colgroup.appendChild(column)
    }

    addPdfColumn('pdf-id-column', idColumnWidth)
    addPdfColumn('pdf-name-column', nameColumnWidth)
    registroMatches.forEach(() => addPdfColumn('pdf-match-column', matchColumnWidth))
    addPdfColumn('pdf-points-column', pointsColumnWidth)
    clonedTable.prepend(colgroup)

    const pdfWindow = window.open('', '_blank')

    if (!pdfWindow) {
      window.alert('Permite las ventanas emergentes para exportar la tabla como PDF.')
      return
    }

    pdfWindow.opener = null
    const printWhenReady = () => {
      const images = Array.from(pdfWindow.document.images)
      const pendingImages = images.filter((image) => !image.complete)
      const print = () => pdfWindow.requestAnimationFrame(() => pdfWindow.print())

      if (pendingImages.length === 0) {
        print()
        return
      }

      void Promise.allSettled(pendingImages.map((image) => new Promise((resolve) => {
        image.addEventListener('load', resolve, { once: true })
        image.addEventListener('error', resolve, { once: true })
      }))).then(print)
    }
    pdfWindow.addEventListener('load', printWhenReady, { once: true })

    pdfWindow.document.write(`
      <!doctype html>
      <html lang="es">
        <head>
          <meta charset="utf-8" />
          <title>Quinielas registradas ${escapePdfText(jornadaTitle)}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Barlow+Condensed:wght@400;600;700;800&family=Barlow:wght@400;500;600;700&display=swap');

            @page { size: letter ${pdfOrientation}; margin: 0.18in 0.18in 0.28in; }
            *,
            *::before,
            *::after {
              box-sizing: border-box;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            html,
            body {
              margin: 0;
              padding: 0;
              width: 100%;
              background: #ffffff !important;
              color: #050505;
              font-family: 'Barlow', Arial, Helvetica, sans-serif;
            }
            .pdf-shell {
              width: ${pdfContentWidth};
              max-width: 100%;
              overflow: visible;
              background: #ffffff !important;
            }
            .pdf-fit {
              width: ${pdfContentWidth};
              max-width: 100%;
            }
            .pdf-top {
              display: grid;
              grid-template-columns: 128px 1fr 128px;
              align-items: start;
              min-height: 82px;
            }
            .pdf-logo {
              display: block;
              width: 112px;
              height: auto;
              margin: 4px 0 0 8px;
            }
            .pdf-counts {
              margin: 6px 0 6px 14px;
              font-family: Arial, Helvetica, sans-serif;
              font-size: 12px;
              line-height: 1.25;
              font-weight: 800;
            }
            .pdf-title {
              margin: 0 0 4px;
              text-align: center;
              color: #ff1010;
              font-family: Arial, Helvetica, sans-serif;
              font-size: 27px;
              font-weight: 900;
              letter-spacing: 1px;
            }
            .pdf-blue-band {
              margin: 0;
              padding: 4px 10px 5px;
              background: #07006d !important;
              color: #ffffff !important;
              text-align: center;
              font-family: Arial, Helvetica, sans-serif;
              font-size: 26px;
              line-height: 1;
              font-weight: 900;
              letter-spacing: 1.5px;
              text-transform: uppercase;
            }
            .pdf-prizes {
              display: flex;
              align-items: center;
              justify-content: center;
              gap: 22px;
              margin: 4px 0 5px;
              font-family: Arial, Helvetica, sans-serif;
              font-size: 22px;
              line-height: 1;
              font-weight: 900;
            }
            .pdf-prizes strong {
              color: #ff1010 !important;
            }
            .pdf-subtitle {
              margin: 0;
              padding: 2px 10px 4px;
              background: #07006d !important;
              color: #ffffff !important;
              text-align: center;
              font-family: Arial, Helvetica, sans-serif;
              font-size: 16px;
              line-height: 1;
              font-weight: 900;
              text-transform: uppercase;
            }
            .registro-table-wrap {
              overflow: visible !important;
              border-radius: 0;
              border: 1px solid rgba(0, 0, 0, 0.75);
              background: #f4f7fb !important;
              box-shadow: none;
              width: ${pdfContentWidth} !important;
              min-width: ${pdfContentWidth} !important;
              max-width: ${pdfContentWidth} !important;
            }
            .registro-table {
              width: ${pdfContentWidth} !important;
              min-width: ${pdfContentWidth} !important;
              max-width: ${pdfContentWidth} !important;
              table-layout: fixed;
              border-collapse: collapse;
              background: #ffffff !important;
            }
            .registro-mobile-title-row,
            .registro-mobile-match-stack-row,
            .registro-mobile-pick-head-row {
              display: none !important;
            }
            .registro-desktop-head-row {
              display: table-row !important;
            }
            .registro-table .registro-id-col,
            .registro-table .registro-name-col,
            .registro-table .registro-points-col,
            .registro-table .registro-match-col {
              min-width: 0;
              max-width: none;
            }
            .registro-table thead th {
              position: static;
              background: #07006d !important;
              color: #ffffff !important;
              height: auto;
              padding: 0 1px;
              text-align: center;
              font-family: 'Barlow Condensed', Arial, Helvetica, sans-serif;
              font-size: 6.5pt;
              letter-spacing: 0.4px;
              text-transform: uppercase;
              border: 1px solid #101010;
              vertical-align: middle;
            }
            .registro-table thead th .registro-team-label {
              display: grid;
              justify-items: center;
              align-items: center;
              gap: 0;
            }
            .registro-table thead th .registro-team-line {
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: center;
              min-height: 9px;
              line-height: 0.75;
              gap: 0;
            }
            .registro-table thead th .registro-team-logo {
              display: block;
              width: 9px;
              height: 9px;
              object-fit: contain;
            }
            .registro-table thead th small {
              display: block;
              margin: 0;
              color: rgba(255, 255, 255, 0.75) !important;
              font-size: 5px;
              letter-spacing: 0.3px;
            }
            .registro-table thead th .registro-team-score {
              display: block;
              height: 5px;
              line-height: 5px;
              font-size: 5px;
            }
            .registro-team-name-score {
              display: inline-flex;
              align-items: center;
              justify-content: center;
              max-width: 100%;
            }
            .registro-team-name-score > span {
              display: none;
            }
            .registro-table tbody td {
              height: auto;
              padding: 1.5px 1px;
              text-align: center;
              border: 1px solid #101010;
              color: #050505 !important;
              font-family: 'Barlow Condensed', Arial, Helvetica, sans-serif;
              font-size: 7.5pt;
              line-height: 1.05;
              font-weight: 800;
              vertical-align: middle;
              background: #ffffff !important;
            }
            .registro-table thead {
              display: table-header-group;
            }
            .registro-table tbody tr {
              break-inside: avoid;
              page-break-inside: avoid;
            }
            .registro-table tbody td:nth-child(1),
            .registro-table tbody td:nth-child(2) {
              background: #f7f7f7 !important;
            }
            .registro-id-col,
            .registro-name-col {
              overflow-wrap: anywhere;
            }
            .registro-name-col {
              white-space: normal;
              overflow: visible;
              text-overflow: clip;
            }
            .registro-pick-cell.hit {
              background: #10d678 !important;
            }
            .registro-pick-cell.miss,
            .registro-pick-cell.empty {
              background: #ffffff !important;
              color: #111111 !important;
            }
            .registro-points-cell {
              background: #fff200 !important;
              color: #000000 !important;
            }
            .registro-points-cell.leader {
              background: #10d678 !important;
            }
            .registro-points-cell.last {
              background: #ff4d4f !important;
              color: #ffffff !important;
            }
            .registro-pick {
              display: block;
              width: 100%;
              padding: 0;
              border: 0;
              background: transparent !important;
              color: inherit !important;
              font: inherit;
              white-space: nowrap;
            }
            .pdf-footer {
              margin-top: 8px;
              text-align: right;
              font-family: Arial, Helvetica, sans-serif;
              font-size: 11px;
              color: #050505 !important;
            }
            @media print {
              body { min-width: 0; }
              .pdf-shell,
              .pdf-fit { width: ${pdfContentWidth}; max-width: 100%; }
            }
          </style>
        </head>
        <body>
          <div class="pdf-shell">
            <div class="pdf-fit">
              <div class="pdf-top">
                <img class="pdf-logo" src="/logo.png" alt="Pronosticos Entre Cuates" />
              </div>
              <div class="pdf-counts">
                <div>Personas en primer lugar: ${escapePdfText(registroFirstPlaceCount)}</div>
                <div>Personas con 0 aciertos: ${escapePdfText(registroZeroPointsCount)}</div>
              </div>
              <h1 class="pdf-title">PRONOSTICOS ENTRE CUATES</h1>
              <div class="pdf-blue-band">SUERTE A TODOS LOS PARTICIPANTES</div>
              <div class="pdf-prizes">
                <span>1&deg; LUGAR <strong>${escapePdfText(firstPrizeLabel)}</strong></span>
                <span>/</span>
                <span>2&deg; LUGAR <strong>${escapePdfText(secondPrizeLabel)}</strong></span>
              </div>
              <div class="pdf-subtitle">${escapePdfText(pdfSubtitle)}</div>
              ${clonedTableWrap.outerHTML}
              <div class="pdf-footer">Pronosticos Entre Cuates</div>
            </div>
          </div>
        </body>
      </html>
    `)
    pdfWindow.document.close()
    pdfWindow.focus()
    return
  }


  const renderRegistroTable = (rows: SavedQuiniela[], showStatus = false) => {
    const leadingColumnSpan = showStatus ? 3 : 2
    const trailingColumnSpan = showStatus ? 2 : 1
    const tableColumnCount = leadingColumnSpan + registroMatches.length + trailingColumnSpan
    const rowPointTotals = rows.map((quiniela) => countQuinielaPoints(quiniela, registroMatches))
    const maxRowPoints = rowPointTotals.length > 0 ? Math.max(...rowPointTotals) : 0
    const minRowPoints = rowPointTotals.length > 0 ? Math.min(...rowPointTotals) : 0
    const hasPointSpread = maxRowPoints > minRowPoints

    return (
    <div className="registro-table-wrap">
      <table className="registro-table">
        <thead>
          <tr className="registro-mobile-title-row">
            <th colSpan={tableColumnCount}>{jornadaTitle}</th>
          </tr>
          <tr className="registro-mobile-match-stack-row">
            <th className="registro-id-col">ID</th>
            <th className="registro-name-col">Nombre</th>
            {showStatus ? <th className="registro-phone-col">Tel.</th> : null}
            {registroMatches.map((match) => (
              <th className="registro-match-col registro-mobile-match-stack" key={`mobile-stack-${match.id}`}>
                <MatchLegBadge leg={match.leg} />
                {renderTeamLogo(match.local, '⚽', 'registro-team-logo')}
                <strong>{match.localScore ?? '-'}</strong>
                <small>vs</small>
                <strong>{match.visitanteScore ?? '-'}</strong>
                {renderTeamLogo(match.visitante, '⚽', 'registro-team-logo')}
              </th>
            ))}
            {showStatus ? <th className="registro-status-col">Estado</th> : null}
            <th className="registro-points-col">Pts</th>
          </tr>
          <tr className="registro-desktop-head-row">
            <th className="registro-id-col">ID</th>
            <th className="registro-name-col">Nombre</th>
            {showStatus ? <th>Teléfono</th> : null}
            {registroMatches.map((match) => (
              <th className="registro-match-col" key={match.id}>
                <span className="registro-team-label">
                  <MatchLegBadge leg={match.leg} />
                  <span className="registro-team-line" title={match.local}>
                    {renderTeamLogo(match.local, '⚽', 'registro-team-logo')}
                    <span className="registro-team-name-score">
                      <strong className="registro-team-score">{match.localScore ?? '-'}</strong>
                    </span>
                  </span>
                  <small>vs</small>
                  <span className="registro-team-line away" title={match.visitante}>
                    {renderTeamLogo(match.visitante, '⚽', 'registro-team-logo')}
                    <span className="registro-team-name-score">
                      <strong className="registro-team-score">{match.visitanteScore ?? '-'}</strong>
                    </span>
                  </span>
                </span>
              </th>
            ))}
            {showStatus ? <th className="registro-status-col">Estado</th> : null}
            <th className="registro-points-col">Puntos</th>
          </tr>
          <tr className="registro-mobile-pick-head-row">
            <th className="registro-id-col">ID</th>
            <th className="registro-name-col">Nombre</th>
            {showStatus ? <th className="registro-phone-col">Tel.</th> : null}
            {registroMatches.map((match) => (
              <th className="registro-match-col" key={`mobile-pick-head-${match.id}`}>
                {getMatchOutcome(match.localScore ?? null, match.visitanteScore ?? null) ?? '-'}
              </th>
            ))}
            {showStatus ? <th className="registro-status-col">Estado</th> : null}
            <th className="registro-points-col">Pts</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((quiniela) => {
            const points = countQuinielaPoints(quiniela, registroMatches)
            const pointsPosition = hasPointSpread
              ? points === maxRowPoints
                ? 'leader'
                : points === minRowPoints
                  ? 'last'
                  : 'middle'
              : 'middle'

            return (
            <tr data-quiniela-id={quiniela.id} key={quiniela.id}>
              <td className="registro-id-col">{quiniela.folio ?? quiniela.id}</td>
              <td className="registro-name-col">{quiniela.nombre}</td>
              {showStatus ? <td className="registro-phone-col">{quiniela.celular || '-'}</td> : null}
              {registroMatches.map((match) => {
                const selection = quiniela.selecciones.find((item) => item.partidoId === match.id)
                const picks = selection?.seleccion ?? []
                const outcome = getMatchOutcome(match.localScore ?? null, match.visitanteScore ?? null)
                const pickCellState = outcome && picks.includes(outcome) ? 'hit' : picks.length > 0 ? 'miss' : 'empty'

                return (
                  <td className={`registro-match-col registro-pick-cell ${pickCellState}`} key={`${quiniela.id}-${match.id}`}>
                    <span className={`registro-pick ${picks.length >= 2 ? 'multi' : picks[0] || 'empty'}`}>
                      {selection ? formatSelection(selection) : '—'}
                    </span>
                  </td>
                )
              })}
              {showStatus ? (
                <td className="registro-status-col">
                  <span className={`registro-status ${quiniela.status}`}>
                    {formatQuinielaStatus(quiniela.status)}
                  </span>
                </td>
              ) : null}
              <td className={`registro-points-col registro-points-cell ${pointsPosition}`}>
                <strong>{points}</strong>
              </td>
            </tr>
            )
          })}
        </tbody>
      </table>
    </div>
    )
  }

  return (
    <div className={`app-shell${navOpen ? ' nav-open' : ''}${activeView === 'registro' ? ' registro-shell' : ''}`}>
      <button className="nav-toggle" onClick={() => setNavOpen((current) => !current)} type="button" aria-expanded={navOpen} aria-label="Abrir o cerrar menu" data-custom-icon="true"><ButtonIcon name="menu" /></button>
      <div className={`nav-backdrop${navOpen ? ' visible' : ''}`} onClick={() => setNavOpen(false)} />

      <nav className={`topnav${navOpen ? ' open' : ''}`}>
        <button className="nav-close" onClick={() => setNavOpen(false)} type="button" aria-label="Cerrar menu" data-custom-icon="true"><ButtonIcon name="cerrar" /></button>
        <div className="topnav-links">
          <button className={`nav-link-btn${activeView === 'home' ? ' active' : ''}`} onClick={() => openView('home')} type="button" data-custom-icon="true"><ButtonIcon name="inicio" /> Inicio</button>
          <button className={`nav-link-btn${activeView === 'registro' ? ' active' : ''}`} onClick={() => openView('registro')} type="button" data-custom-icon="true"><ButtonIcon name="registro" /> Registro al momento/Verificador</button>
          <button className={`nav-link-btn${activeView === 'admin' ? ' active' : ''}`} onClick={() => openView('admin')} type="button" data-custom-icon="true"><ButtonIcon name="admin" /> Admin</button>
        </div>
        <div className="topnav-social" aria-label="Redes sociales">
          <a className="social-btn social-facebook" href={FACEBOOK_PROFILE_URL} onClick={() => setNavOpen(false)} rel="noopener noreferrer" target="_blank" data-custom-icon="true"><ButtonIcon name="facebook" /> Facebook</a>
          <a className="social-btn social-whatsapp" href={WHATSAPP_DESTINATION_URL} onClick={() => setNavOpen(false)} rel="noopener noreferrer" target="_blank" data-custom-icon="true"><ButtonIcon name="whatsapp" /> WhatsApp</a>
        </div>
      </nav>

      {activeView === 'home' ? (
        <>
          <header className="hero">
            <div className="hero-inner">
              <div className="hero-prize" aria-label="Premios de la jornada">
                <div className="hero-prize-item">
                  <span className="label"><img className="prize-trophy" src="/trofeo-dorado.svg" alt="" aria-hidden="true" />Primer lugar</span>
                  <strong className="amount">{firstPrizeLabel}</strong>
                </div>
                <div className="hero-prize-item">
                  <span className="label"><img className="prize-trophy" src="/trofeo-plateado.svg" alt="" aria-hidden="true" /><span className="second-prize-label">Segundo lugar <span>acumulado</span></span></span>
                  <strong className="amount">{secondPrizeLabel}</strong>
                </div>
              </div>

              <div className="hero-center">
                <img src="/logo.webp" className="hero-logo" alt="Pronosticos Entre Cuates" onError={(event) => { event.currentTarget.style.display = 'none' }} />
                <div className="hero-edition">
                  <span>PRONOSTICOS ENTRE</span> CUATES
                </div>
                <div className="edition-sub">
                  EDICION <span>{APP_CONFIG.edition}</span>
                </div>
              </div>
              <div className="hero-close">
                <div className="label">⏰ Cierre</div>
                <div className="time">{jornada?.closeAt ? new Date(jornada.closeAt).toLocaleDateString('es-MX') : APP_CONFIG.closeLabel}</div>
                <div className="time small">{jornada?.closeAt ? new Date(jornada.closeAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) : APP_CONFIG.closeTime}</div>
              </div>
            </div>
          </header>

          <div className="prize-banner">
            <p>
              3 DOBLES <span className="highlight">$30</span> / 5 DOBLES <span className="highlight">$50</span> - UNICAS JUGADAS A ELEGIR - ULTIMO PREMIO
            </p>
          </div>

          <div className="input-block mobile-mode-block">
            <div className="input-label">Modalidad</div>
            <div className="mode-options">
              {MODALIDADES.map((option) => (
                <button
                  className={`mode-option${modalidad === option ? ' active' : ''}`}
                  disabled={!registrosAbiertos}
                  key={option}
                  onClick={() => handleModalidadChange(option)}
                  type="button"
                >
                  <span>{option}</span>
                  <strong>${getCosto(option)}</strong>
                </button>
              ))}
            </div>
            <div className="mode-hint">Debes seleccionar exactamente 3 o 5 dobles, según la modalidad.</div>
          </div>

          {dataLoading ? <div className="app-notice">Cargando datos de la jornada...</div> : null}
          {dataError ? <div className="app-notice error">{dataError}</div> : null}
          {jornadaPendientePorFecha ? <div className="app-notice">Esta jornada abre el {new Date(jornada!.openAt!).toLocaleString('es-MX')}</div> : null}
          {jornadaCerradaPorFecha ? <div className="app-notice error">Esta jornada esta cerrada</div> : null}
          {!jornadaPendientePorFecha && !jornadaCerradaPorFecha && !registrosAbiertos ? <div className="app-notice error">Los registros de esta jornada estan cerrados.</div> : null}

          <main className="main-container">
            <div className="left-column">
              <div className="matches-panel">
                <div className={`progress-card${progresoCompleto ? ' complete' : ''}`} id="progress-dots" aria-label="Progreso de partidos seleccionados">
                  <div className="progress-head">
                    <div className="progress-sub">
                      {partidosCompletos} de {matches.length} partidos seleccionados
                    </div>
                    <div className="progress-percent">{Math.round(progresoPorcentaje)}%</div>
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={progresoStyle} />
                  </div>
                  <div className="progress-state">{progresoCompleto ? (doblesUsados === maxDobles ? 'Listo para guardar la quiniela' : `Selecciona exactamente ${maxDobles} dobles`) : 'Completa los partidos para terminar'}</div>
                </div>

                <div className="matches-content">
                  <div className="date-divider">Partidos de la Jornada - logos de TheSportsDB</div>
                  <div className="matches-wrap" id="matches-container">
                    {publicMatches.length === 0 ? (
                      <div className="combo-empty">No hay partidos disponibles para seleccionar en este momento.</div>
                    ) : null}
                    {publicMatches.map((match, index) => (
                      <div className={`match-row${index % 2 === 1 ? ' alt' : ''}`} key={match.id}>
                        <MatchLegBadge leg={match.leg} />
                        <div className="match-top">
                          <div className="team-badge team-home">
                            {renderTeamLogo(match.local, '⚽', 'team-logo-img')}
                            <div className="team-name-home">{match.local}</div>
                          </div>
                          <div className="match-vs">vs</div>
                          <div className="team-badge team-away">
                            <div className="team-name-away">{match.visitante}</div>
                            {renderTeamLogo(match.visitante, '⚽', 'team-logo-img')}
                          </div>
                        </div>
                        <div className="lev-group">
                          {(['L', 'E', 'V'] as PickOption[]).map((option) => {
                            const currentSelection = selecciones.find((selection) => selection.partidoId === match.id)?.seleccion ?? []
                            const isActive = currentSelection.includes(option)

                            return (
                              <button
                                className={`lev-btn ${isActive ? `active-${option}` : ''}`}
                                disabled={!registrosAbiertos}
                                key={option}
                                onClick={() => handleSelection(match.id, option)}
                                type="button"
                              >
                                {option}
                              </button>
                            )
                          })}
                        </div>
                        <div className="match-time-away">
                          <span className={`time-badge ${match.timeClass}`}>{formatMatchTime(match.time)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="right-column">
              <div className="bottom-section">
                <div className="input-block desktop-mode-block">
                  <div className="input-label">Modalidad</div>
                  <div className="mode-options">
                    {MODALIDADES.map((option) => (
                      <button
                        className={`mode-option${modalidad === option ? ' active' : ''}`}
                        disabled={!registrosAbiertos}
                        key={option}
                        onClick={() => handleModalidadChange(option)}
                        type="button"
                      >
                        <span>{option}</span>
                        <strong>${getCosto(option)}</strong>
                      </button>
                    ))}
                  </div>
                  <div className="mode-hint">Debes seleccionar exactamente 3 o 5 dobles, según la modalidad.</div>
                </div>

                <div className="input-block">
                  <div className="input-label">Tu Nombre</div>
                  <input autoComplete="name" className="input-field" disabled={!registrosAbiertos} id="input-name" maxLength={100} placeholder="Ingresa tu nombre completo" value={nombre} onChange={(event) => setNombre(event.target.value)} />
                </div>

                <div className="input-block">
                  <div className="input-label">Celular</div>
                  <input
                    className="input-field"
                    autoComplete="tel"
                    disabled={!registrosAbiertos}
                    id="input-phone"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder="Numero de celular"
                    type="tel"
                    value={celular}
                    onChange={(event) => setCelular(normalizePhone(event.target.value).slice(0, 10))}
                  />
                </div>
              </div>

              <div className="cost-bar">
                <div>
                  <div className="cost-label">Costo actual</div>
                  <div className="cost-amount" id="cost-display">
                    ${costoActual.toFixed(2)}
                  </div>
                </div>
                <div className="quinielas-total">
                  Dobles usados: <span id="dobles-display">{doblesUsados}/{maxDobles}</span>
                </div>
                <div className="quinielas-total">
                  Combinaciones: <span id="combos-display">{combinaciones.length}</span>
                </div>
                <div className="close-mini">Guardadas: {draftQuinielas.length}</div>
              </div>

              <div className="input-block combination-block">
                <div className="input-label">Resultados actuales</div>
                {progresoCompleto ? (
                  <>
                    <div className="mode-hint">Se generaron {combinaciones.length} combinaciones con tus selecciones actuales.</div>
                    <div className="results-line" aria-label="Resumen de resultados por partido">
                      {publicSelections.map((selection, index) => (
                        <span className="results-pill" key={`${selection.partidoId}-${index}`}>
                          {selection.seleccion.join('/') || '—'}
                        </span>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="combo-empty">Completa todos los partidos para generar combinaciones.</div>
                )}
              </div>

              <div className="actions">
                <button className="btn btn-clear" id="clear-btn" onClick={limpiar} type="button" disabled={!registrosAbiertos} data-custom-icon="true"><ButtonIcon name="limpiar" /> Limpiar</button>
                <button className="btn btn-add" id="add-btn" onClick={agregarQuiniela} type="button" disabled={!puedeAgregar} data-custom-icon="true"><ButtonIcon name="agregar" /><span>Agregar quiniela</span></button>
                <button className="btn btn-random" id="random-btn" onClick={aleatorio} type="button" disabled={!registrosAbiertos} data-custom-icon="true"><ButtonIcon name="aleatorio" /> Aleatorio</button>
              </div>

              <button className={`btn-send${!registrosAbiertos ? ' blocked' : ''}`} id="send-btn" onClick={sendWhatsApp} type="button" disabled={sending || !registrosAbiertos} data-custom-icon="true"><ButtonIcon name="whatsapp" /> {sending ? 'Registrando quinielas...' : registrosAbiertos ? 'Enviar por WhatsApp' : 'Jornada bloqueada'}</button>

              <div className="quinielas-list">
                {visibleQuinielas.length === 0 ? (
                  <div className="empty-msg" id="empty-msg">
                    No has agregado ninguna Quiniela...
                  </div>
                ) : null}
                <div id="quinielas-container">
                  {visibleQuinielas.map((quiniela) => (
                    <div className="quiniela-item" key={quiniela.id}>
                      <div className="qi-name">
                        {quiniela.nombre}
                        {quiniela.celular ? ` - ${quiniela.celular}` : ''}
                      </div>
                      <div className="qi-meta">
                        {quiniela.modalidad} · {quiniela.doblesUsados} dobles · {quiniela.combinaciones.length} combos
                      </div>
                      <div className="qi-picks">
                        {quiniela.selecciones.map((selection, index) => (
                          <div className={`pick-chip ${selection.seleccion.length >= 2 ? 'multi' : selection.seleccion[0] || ''}`} key={`${quiniela.id}-${index}`}>
                            {formatSelection(selection)}
                          </div>
                        ))}
                      </div>
                      <div className="qi-cost">${quiniela.costo}</div>
                      <button className="qi-del" onClick={() => removeQuiniela(quiniela.id)} type="button" data-custom-icon="true" aria-label="Eliminar quiniela"><ButtonIcon name="eliminar" /></button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </main>
        </>
      ) : activeView === 'registro' ? (
        <main className="registro-view">
          <section className="registro-hero">
            <div className="registro-kicker">📋 Consulta privada</div>
            <h1>Registro al momento/Verificador</h1>
            <p>Verifica tu quiniela, revisa las capturas aprobadas y consulta los resultados de la jornada en un solo lugar.</p>
            <div className="lookup-form">
              <input autoComplete="off" className="input-field" maxLength={40} placeholder="Folio, por ejemplo Q1-000001" value={lookupFolio} onChange={(event) => { setLookupFolio(event.target.value); clearLookupState() }} />
              <input autoComplete="tel" className="input-field" inputMode="tel" maxLength={10} placeholder="Celular completo" value={lookupPhone} onChange={(event) => { setLookupPhone(normalizePhone(event.target.value)); clearLookupState() }} />
              <input autoComplete="name" className="input-field" maxLength={100} placeholder="Nombre registrado" value={lookupName} onChange={(event) => { setLookupName(event.target.value); clearLookupState() }} />
              <button className="registro-back" onClick={handleLookup} type="button" data-custom-icon="true"><ButtonIcon name="buscar" /> Consultar</button>
            </div>
            {lookupMessage ? <div className="app-notice error">{lookupMessage}</div> : null}
            {lookupHasSearched && lookupResults.length > 0 ? (
              <div className="lookup-table-area">
                {renderRegistroTable(lookupResults, true)}
              </div>
            ) : null}
            <div className="registro-stats">
              <article>
                <span>Aprobadas</span>
                <strong>{registroQuinielas.length}</strong>
              </article>
              <article>
                <span>Partidos</span>
                <strong>{registroMatches.length}</strong>
              </article>
              <article>
                <span>Personas en primer lugar</span>
                <strong>{registroFirstPlaceCount}</strong>
              </article>
              <article>
                <span>Personas con 0 aciertos</span>
                <strong>{registroZeroPointsCount}</strong>
              </article>
            </div>
          </section>

          <section className="registro-card">
            <div className="registro-card-head">
              <div>
                <h2>Quinielas registradas {jornadaTitle}</h2>
                <p>Vista tipo tabla para revisar cada captura sin salir del diseño principal.</p>
              </div>
              <div className="registro-actions">
                <button className="registro-export" disabled={registroRankingRows.length === 0} onClick={exportRegistroPdf} type="button" data-custom-icon="true"><ButtonIcon name="descargar-pdf" /> Exportar PDF</button>
              </div>
            </div>

            <div className="ranking-filters" aria-label="Filtros de quinielas registradas">
              <select className="filter-select" value={rankingModalFilter} onChange={(event) => setRankingModalFilter(event.target.value as 'all' | Modalidad)}>
                <option value="all">Todas las modalidades</option>
                {MODALIDADES.map((option) => (
                  <option key={option} value={option}>{option}</option>
                ))}
              </select>
              <select className="filter-select" disabled={registroMaxPoints === 0} value={rankingSortOrder} onChange={(event) => setRankingSortOrder(event.target.value as 'desc' | 'asc')}>
                <option value="desc">{registroMaxPoints === 0 ? 'Más recientes primero' : 'Mayor puntaje'}</option>
                <option value="asc">Menor puntaje</option>
              </select>
            </div>

            {approvedLoading ? (
              <div className="registro-empty">Cargando quinielas aprobadas...</div>
            ) : registroQuinielas.length === 0 ? (
              <div className="registro-empty">{registroJornadaId ? 'Todavia no hay quinielas aprobadas para esta jornada.' : 'No hay una jornada vigente en este momento.'}</div>
            ) : registroRankingRows.length === 0 ? (
              <div className="registro-empty">No hay quinielas que coincidan con los filtros.</div>
            ) : (
              renderRegistroTable(registroRankingRows)
            )}
          </section>

        </main>
      ) : null}

      {adminVisited && (
        <Suspense fallback={<div className="app-notice">Cargando administración...</div>}>
          <AdminPanel
            visible={activeView === 'admin'}
            matches={matches}
            setMatches={setMatches}
            adminMatches={adminMatches}
            setAdminMatches={setAdminMatches}
            jornada={jornada}
            jornadas={jornadas}
            tournaments={tournaments}
            quinielas={quinielas}
            setQuinielas={setQuinielas}
            adminTab={adminTab}
            setAdminTab={setAdminTab}
            setNavOpen={setNavOpen}
            setActiveView={setActiveView}
            adminAuthenticated={adminAuthenticated}
            setAdminAuthenticated={setAdminAuthenticated}
            adminEmail={adminEmail}
            setAdminEmail={setAdminEmail}
            adminLoginEmail={adminLoginEmail}
            setAdminLoginEmail={setAdminLoginEmail}
            toast={toast}
            setToast={setToast}
            refreshQuinielas={refreshQuinielas}
            isJornadaOpenBySchedule={isJornadaOpenBySchedule}
          />
        </Suspense>
      )}

      {noticeModal ? (
        <div className="modal-overlay show" role="presentation">
          <div aria-labelledby="notice-modal-title" aria-modal="true" className="modal-card" role="dialog">
            <div className="modal-title" id="notice-modal-title">Aviso</div>
            <div className="modal-body">{noticeModal}</div>
            <div className="modal-actions">
              <button autoFocus className="modal-btn confirm-accept" onClick={() => setNoticeModal(null)} type="button" data-custom-icon="true"><ButtonIcon name="aceptar" /> Aceptar</button>
            </div>
          </div>
        </div>
      ) : null}

      {activeView !== 'admin' ? (
        <footer className="footer">
          Desarrollado por <a href="https://www.rrad.dev/" target="_blank" rel="noopener noreferrer">RRAD.dev</a> 2026 · Todos los derechos reservados
        </footer>
      ) : null}
    </div>
  )
}
export default App
