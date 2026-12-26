import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore, update, uid, calendarFeedUrl } from '../lib/store'
import type { Cadence, Reminder } from '../lib/types'
import { CATALOG, CATALOG_BY_CATEGORY, CATEGORIES, type Preset } from '../data/catalog'
import { addDays, addMonths, advance, cadenceLabel, daysBetween, fromISO, longDate, relativeDue, shortDate, toISO, today } from '../lib/dates'
import { downloadICS } from '../lib/ics'
import { Cal, Check, ChevL, ChevR, Pencil, Plus, Trash, X } from '../components/Icons'
import { Sheet } from '../components/Sheet'
import { autoFocusUnlessTouch, noAutofill } from '../lib/device'
import { toast } from '../components/Toasts'

type Filter = { kind: 'radar' } | { kind: 'all' } | { kind: 'cat'; name: string }

export function FutureMe() {
  const { state } = useStore()
  const [filter, setFilter] = useState<Filter>({ kind: 'radar' })
  const [picker, setPicker] = useState(false)
  const [cal, setCal] = useState(false)
  const [dating, setDating] = useState<Reminder | null>(null)
  const [reset, setReset] = useState(false)
  const [editing, setEditing] = useState<Reminder | 'new' | null>(null)

  const rem = state.reminders
  const now = today()

  const onRadar = useMemo(
    () => rem.filter((r) => !r.done && daysBetween(now, r.due) <= r.lead).sort((a, b) => a.due.localeCompare(b.due)),
    [rem, now],
  )
  const categories = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of rem) if (!r.done) m.set(r.category, (m.get(r.category) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'de'))
  }, [rem])

  const visible = useMemo(() => {
    const base =
      filter.kind === 'radar' ? onRadar : filter.kind === 'cat' ? rem.filter((r) => r.category === filter.name) : rem
    return [...base].sort((a, b) => Number(!!a.done) - Number(!!b.done) || a.due.localeCompare(b.due))
  }, [filter, rem, onRadar])

  function complete(r: Reminder) {
    update((d) => {
      const i = d.reminders.findIndex((x) => x.id === r.id)
      if (i < 0) return
      const item = d.reminders[i]
      item.lastDone = today()
      if (item.cadence.type === 'once') item.done = true
      else {
        // Von heute aus weiterzaehlen, nicht vom alten Termin — sonst staut sich alles auf.
        const base = daysBetween(item.due, today()) > 0 ? today() : item.due
        item.due = advance(base, item.cadence)
      }
    })
    toast(`„${r.title}" erledigt`)
  }

  /** Abbestellen: der Eintrag verschwindet, der Katalog bietet ihn wieder an. */
  function drop(r: Reminder) {
    update((d) => { d.reminders = d.reminders.filter((x) => x.id !== r.id) })
    toast(`„${r.title}" abbestellt`)
  }

  return (
    <>
      <div className="today-head">
        <div>
          <div className="eyebrow">Future Me Problems</div>
          <h1 className="display">Das Zeug, das dich <em>später</em> einholt.</h1>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn--ghost" onClick={() => setCal(true)} disabled={!rem.length}><Cal /> Kalender</button>
          <button className="btn btn--ghost" onClick={() => setPicker(true)}>Aus dem Regal</button>
          <button className="btn btn--quiet" onClick={() => setReset(true)} disabled={!rem.length}>Aufräumen</button>
          <button className="btn btn--primary" onClick={() => setEditing('new')}><Plus /> Eigenes</button>
        </div>
      </div>

      <div className="fm-layout">
        <aside className="fm-side">
          <button className="fm-cat" aria-current={filter.kind === 'radar'} onClick={() => setFilter({ kind: 'radar' })}>
            Radar <span>{onRadar.length}</span>
          </button>
          <button className="fm-cat" aria-current={filter.kind === 'all'} onClick={() => setFilter({ kind: 'all' })}>
            Alles <span>{rem.length}</span>
          </button>
          {categories.length > 0 && <hr className="divider" style={{ margin: '8px 0' }} />}
          {categories.map(([name, n]) => (
            <button key={name} className="fm-cat" aria-current={filter.kind === 'cat' && filter.name === name} onClick={() => setFilter({ kind: 'cat', name })}>
              {name} <span>{n}</span>
            </button>
          ))}
        </aside>

        <div className="fm-list">
          {visible.length === 0 && (
            <div className="empty">
              <strong>{filter.kind === 'radar' ? 'Nichts auf dem Radar.' : 'Noch nichts hier.'}</strong>
              {filter.kind === 'radar'
                ? 'Alles weit genug weg. Genieß es.'
                : 'Zieh dir was aus dem Regal oder leg was Eigenes an.'}
            </div>
          )}
          {visible.map((r) => {
            const d = daysBetween(now, r.due)
            const overdue = !r.done && d < 0
            const soon = !r.done && d >= 0 && d <= r.lead
            return (
              <div key={r.id} className={'fm-item' + (overdue ? ' fm-item--due' : soon ? ' fm-item--soon' : '')}>
                <button className="tick" onClick={() => complete(r)} aria-label="Erledigt" title="Erledigt"
                  style={r.done ? { background: 'var(--good)', borderColor: 'var(--good)', color: '#fff' } : undefined}>
                  <Check />
                </button>
                <div className="fm-body">
                  <button className="fm-title" style={{ textAlign: 'left', textDecoration: r.done ? 'line-through' : undefined, opacity: r.done ? 0.5 : 1 }} onClick={() => setEditing(r)}>
                    {r.title}
                  </button>
                  <div className="fm-meta">
                    <span>{r.category}</span>
                    <span className="mono">{cadenceLabel(r.cadence)}</span>
                    {r.lastDone && <span className="mono">zuletzt {shortDate(r.lastDone)}</span>}
                    {r.notes && <span style={{ color: 'var(--ink-4)' }}>{r.notes}</span>}
                  </div>
                </div>
                <div className="fm-right">
                  {r.done ? (
                    <span className="chip chip--good">erledigt</span>
                  ) : (
                    <button
                      className={'chip chip--btn ' + (overdue ? 'chip--warn' : soon ? 'chip--sel' : 'chip--line')}
                      onClick={() => setDating(r)}
                      title="Termin ändern"
                    >
                      {relativeDue(r.due, now)}
                      <span className="chip-date">{shortDate(r.due)}</span>
                    </button>
                  )}
                  <button className="fm-act" onClick={() => setEditing(r)} aria-label="Bearbeiten" title="Bearbeiten">
                    <Pencil />
                  </button>
                  <button className="fm-act fm-act--drop" onClick={() => drop(r)} aria-label="Abbestellen" title="Abbestellen">
                    <X />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {cal && <CalendarSheet onClose={() => setCal(false)} />}
      {dating && <DueSheet reminder={dating} onClose={() => setDating(null)} />}
      {reset && (
        <ResetSheet
          scope={filter.kind === 'cat' ? filter.name : null}
          onClose={() => setReset(false)}
        />
      )}
      {picker && <CatalogPicker onClose={() => setPicker(false)} />}
      {editing && <ReminderEditor reminder={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

/* ---------------------------------------------------------------- */

/**
 * Kategorie waehlen oder neu schreiben.
 *
 * Vorher stand hier ein Feld mit `datalist` — Safari auf dem iPhone zeigt die
 * praktisch nie an, und man sah nicht, welche Kategorien es ueberhaupt gibt.
 * Diese Liste oeffnet sich beim Antippen, filtert waehrend des Tippens und
 * bietet unverbrauchte Eingaben ausdruecklich als neue Kategorie an.
 */
function CategoryPicker({ value, onChange, options, counts }: {
  value: string
  onChange: (v: string) => void
  options: string[]
  counts: Record<string, number>
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [open])

  const needle = query.trim().toLowerCase()
  const shown = needle ? options.filter((o) => o.toLowerCase().includes(needle)) : options
  const isNew = needle.length > 0 && !options.some((o) => o.toLowerCase() === needle)

  const pick = (v: string) => {
    onChange(v)
    setQuery('')
    setOpen(false)
  }

  return (
    <div className="catpick" ref={boxRef}>
      <button
        id="r-cat"
        type="button"
        className={'catpick-field' + (value ? '' : ' catpick-field--empty')}
        onClick={() => { setOpen((o) => !o); setQuery('') }}
        aria-expanded={open}
      >
        <span>{value || 'Wählen oder neu schreiben'}</span>
        <ChevR className={'catpick-caret' + (open ? ' catpick-caret--open' : '')} />
      </button>

      {open && (
        <div className="catpick-panel">
          <input
            className="catpick-search"
            placeholder="Suchen oder neue Kategorie …"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && needle) { e.preventDefault(); pick(query.trim()) }
              if (e.key === 'Escape') setOpen(false)
            }}
            autoFocus={autoFocusUnlessTouch}
            {...noAutofill}
          />

          <div className="catpick-list">
            {isNew && (
              <button className="catpick-row catpick-row--new" onClick={() => pick(query.trim())}>
                <Plus />
                <span>„{query.trim()}" anlegen</span>
              </button>
            )}
            {shown.map((o) => (
              <button
                key={o}
                className={'catpick-row' + (o === value ? ' catpick-row--on' : '')}
                onClick={() => pick(o)}
              >
                <span className="catpick-name">{o}</span>
                {counts[o] ? <span className="mono">{counts[o]}</span> : null}
              </button>
            ))}
            {!shown.length && !isNew && (
              <div className="catpick-empty">Nichts gefunden.</div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

const SHIFTS: { label: string; days?: number; months?: number }[] = [
  { label: 'morgen', days: 1 },
  { label: 'in 1 Woche', days: 7 },
  { label: 'in 1 Monat', months: 1 },
  { label: 'in 3 Monaten', months: 3 },
  { label: 'in 6 Monaten', months: 6 },
  { label: 'in 1 Jahr', months: 12 },
]

/** Nur der naechste Termin — ohne den Rhythmus anzufassen. */
function DueSheet({ reminder, onClose }: { reminder: Reminder; onClose: () => void }) {
  const [due, setDue] = useState(reminder.due)

  const save = (value: string) => {
    update((d) => {
      const i = d.reminders.findIndex((x) => x.id === reminder.id)
      if (i >= 0) d.reminders[i] = { ...d.reminders[i], due: value, done: false }
    })
    onClose()
  }

  return (
    <Sheet
      title={reminder.title}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--ghost" onClick={onClose}>Abbrechen</button>
          <button className="btn btn--primary" onClick={() => save(due)}>Übernehmen</button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="due-date">Fällig am</label>
        <input id="due-date" className="input mono" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
      </div>

      <div className="field">
        <label>Oder schnell verschieben</label>
        <div className="choice">
          {SHIFTS.map((sh) => {
            const target = sh.months ? addMonths(today(), sh.months) : addDays(today(), sh.days ?? 0)
            return (
              <button key={sh.label} onClick={() => setDue(target)} aria-pressed={due === target}>
                {sh.label}
              </button>
            )
          })}
        </div>
      </div>

      <p className="chart-note" style={{ margin: 0 }}>
        Ändert nur den nächsten Termin. Der Rhythmus <b>{cadenceLabel(reminder.cadence)}</b> bleibt
        und zählt ab hier weiter — den änderst du über den Titel.
      </p>
    </Sheet>
  )
}

/** Abbestellen in groesseren Portionen. */
function ResetSheet({ scope, onClose }: { scope: string | null; onClose: () => void }) {
  const { state } = useStore()
  const [confirm, setConfirm] = useState<null | 'done' | 'scope' | 'all'>(null)

  const rem = state.reminders
  const doneCount = rem.filter((r) => r.done).length
  const scopeCount = scope ? rem.filter((r) => r.category === scope).length : 0

  const run = (what: 'done' | 'scope' | 'all') => {
    update((d) => {
      if (what === 'done') d.reminders = d.reminders.filter((r) => !r.done)
      else if (what === 'scope') d.reminders = d.reminders.filter((r) => r.category !== scope)
      else d.reminders = []
    })
    toast(what === 'all' ? 'Future Me Problems geleert' : 'Abbestellt')
    onClose()
  }

  const Row = ({ id, title, sub, n }: { id: 'done' | 'scope' | 'all'; title: string; sub: string; n: number }) => (
    <div className="reset-row">
      <div>
        <div className="fm-title">{title}</div>
        <div className="fm-meta"><span>{sub}</span></div>
      </div>
      {confirm === id ? (
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="btn btn--quiet btn--sm" onClick={() => setConfirm(null)}>Abbrechen</button>
          <button className="btn btn--primary btn--sm" onClick={() => run(id)}>Wirklich</button>
        </div>
      ) : (
        <button className="btn btn--ghost btn--sm btn--danger" disabled={n === 0} onClick={() => setConfirm(id)}>
          {n} entfernen
        </button>
      )}
    </div>
  )

  return (
    <Sheet
      title="Aufräumen"
      onClose={onClose}
      footer={<button className="btn btn--primary" onClick={onClose}>Fertig</button>}
    >
      <Row id="done" title="Erledigte" sub="Einmalige Sachen, die durch sind" n={doneCount} />
      {scope && (
        <Row id="scope" title={scope} sub="Alles aus dieser Kategorie" n={scopeCount} />
      )}
      <Row id="all" title="Alles" sub="Die Liste ist danach leer" n={rem.length} />
      <p className="chart-note" style={{ margin: 0 }}>
        Abbestellte Einträge stehen im Regal wieder zur Auswahl. Erfasste Termine aus
        dem Everything Checker sind davon nicht betroffen.
      </p>
    </Sheet>
  )
}

/**
 * Alle Termine eines Eintrags zwischen `from` und `to`.
 *
 * `due` ist nur der naechste. Fuer einen Monatsueberblick muss der Rhythmus
 * weitergerechnet werden — eine woechentliche Sache steht vier Mal im Monat.
 * Der Zaehler ist eine Bremse gegen kaputte Rhythmen, nicht Teil der Logik.
 */
function occurrences(r: Reminder, from: string, to: string): string[] {
  if (r.done) return []
  if (r.cadence.type === 'once') return r.due >= from && r.due <= to ? [r.due] : []
  const out: string[] = []
  let d = r.due
  let guard = 0
  while (d < from && guard++ < 500) d = advance(d, r.cadence)
  while (d <= to && guard++ < 500) {
    out.push(d)
    d = advance(d, r.cadence)
  }
  return out
}

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli',
  'August', 'September', 'Oktober', 'November', 'Dezember']

/** Monatsraster, montags beginnend. Fuehrende und nachlaufende Tage bleiben leer. */
function monthGrid(anchor: string): (string | null)[] {
  const d = fromISO(anchor)
  const first = new Date(d.getFullYear(), d.getMonth(), 1)
  const days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  const lead = (first.getDay() + 6) % 7
  const cells: (string | null)[] = Array.from({ length: lead }, () => null)
  for (let i = 1; i <= days; i++) cells.push(toISO(new Date(d.getFullYear(), d.getMonth(), i)))
  while (cells.length % 7 !== 0) cells.push(null)
  return cells
}

function CalendarSheet({ onClose }: { onClose: () => void }) {
  const { state, userId } = useStore()
  const [url, setUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const now = today()
  const [anchor, setAnchor] = useState(now)
  const [pick, setPick] = useState<string | null>(now)

  useEffect(() => { void calendarFeedUrl().then(setUrl) }, [userId])

  const webcal = url?.replace(/^https?:/, 'webcal:')

  const cells = useMemo(() => monthGrid(anchor), [anchor])
  const span = useMemo(() => {
    const real = cells.filter((c): c is string => c !== null)
    return { from: real[0], to: real[real.length - 1] }
  }, [cells])

  /** Tag -> die Eintraege, die an dem Tag anstehen. */
  const byDay = useMemo(() => {
    const map = new Map<string, Reminder[]>()
    for (const r of state.reminders) {
      for (const d of occurrences(r, span.from, span.to)) {
        const list = map.get(d)
        if (list) list.push(r)
        else map.set(d, [r])
      }
    }
    return map
  }, [state.reminders, span])

  const month = fromISO(anchor)
  const shift = (n: number) => {
    const next = addMonths(`${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}-01`, n)
    setAnchor(next)
    setPick(null)
  }

  const shown = pick ? byDay.get(pick) ?? [] : []

  return (
    <Sheet title="Kalender" wide onClose={onClose}
      footer={<button className="btn btn--primary" onClick={onClose}>Schließen</button>}>

      <div className="cal">
        <div className="cal-head">
          <button className="arrowbtn" onClick={() => shift(-1)} aria-label="Monat zurück"><ChevL /></button>
          <div className="cal-month">{MONTHS[month.getMonth()]} {month.getFullYear()}</div>
          <button className="arrowbtn" onClick={() => shift(1)} aria-label="Monat vor"><ChevR /></button>
          {anchor.slice(0, 7) !== now.slice(0, 7) && (
            <button className="btn btn--quiet btn--sm" onClick={() => { setAnchor(now); setPick(now) }}>Heute</button>
          )}
        </div>

        <div className="cal-grid">
          {['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((w) => (
            <div className="cal-wd" key={w}>{w}</div>
          ))}
          {cells.map((d, i) => {
            if (!d) return <div className="cal-cell cal-cell--out" key={`x${i}`} />
            const list = byDay.get(d) ?? []
            const late = d < now && list.length > 0
            return (
              <button
                key={d}
                className={'cal-cell'
                  + (d === now ? ' cal-cell--today' : '')
                  + (d === pick ? ' cal-cell--sel' : '')
                  + (list.length ? ' cal-cell--has' : '')}
                onClick={() => setPick(d === pick ? null : d)}
              >
                <span className="cal-n">{fromISO(d).getDate()}</span>
                <span className="cal-dots">
                  {list.slice(0, 3).map((r, k) => (
                    <i className={'cal-dot' + (late ? ' cal-dot--late' : '')} key={r.id + k} />
                  ))}
                </span>
              </button>
            )
          })}
        </div>

        <div className="cal-list">
          {!pick ? (
            <span className="cal-empty">Tag antippen.</span>
          ) : shown.length === 0 ? (
            <span className="cal-empty">{longDate(pick)} — nichts.</span>
          ) : (
            <>
              <div className="cal-list-head">{longDate(pick)}</div>
              {shown.map((r) => (
                <div className="cal-item" key={r.id}>
                  <span className="cal-item-title">{r.title}</span>
                  <span className="cal-item-meta">{r.category} · {cadenceLabel(r.cadence)}</span>
                </div>
              ))}
            </>
          )}
        </div>
      </div>

      <hr className="divider" />

      <div className="field">
        <label>Einmalig exportieren</label>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button className="btn btn--ghost btn--sm" onClick={() => downloadICS(state.reminders)}>
            .ics herunterladen
          </button>
          <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
            Doppelklick öffnet Apple Kalender. Spätere Änderungen kommen nicht mit.
          </span>
        </div>
      </div>

      <hr className="divider" />

      <div className="field">
        <label>Dauerhaft abonnieren</label>
        {url ? (
          <>
            <div style={{ display: 'flex', gap: 8 }}>
              <input className="input mono" readOnly value={url} style={{ fontSize: 12 }} onFocus={(e) => e.currentTarget.select()} />
              <button className="btn btn--ghost btn--sm" onClick={() => {
                void navigator.clipboard.writeText(url)
                setCopied(true)
                setTimeout(() => setCopied(false), 1600)
              }}>{copied ? 'Kopiert' : 'Kopieren'}</button>
            </div>
            <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: '10px 0 0', lineHeight: 1.6 }}>
              Apple Kalender → <b>Ablage → Neues Kalenderabo</b>, Link einsetzen, Aktualisierung
              auf „Täglich". Jeder Eintrag bringt seine Vorwarnung als Alarm mit — die
              Benachrichtigung kommt dann vom Mac oder iPhone, nicht aus dieser App.
              {webcal && <> Auf dem iPhone reicht <a href={webcal}>dieser Link</a>.</>}
            </p>
            <p style={{ fontSize: 12, color: 'var(--ink-3)', margin: '8px 0 0' }}>
              Der Link ist dein Schlüssel — wer ihn hat, sieht die Liste. Nicht weitergeben.
            </p>
            {/* Laeuft ueber denselben Feed. Eine feste Uhrzeit braucht kein
                Web-Push: das Telefon hat eine Uhr, der Kalender hat Alarme. */}
            <label className="dash-zeile" style={{ marginTop: 18 }}>
              <span>Täglich</span>
              <input className="input" type="time" value={state.meta.checkin ?? ''}
                onChange={(e) => update((d) => { d.meta.checkin = e.target.value })} />
            </label>
            <p style={{ fontSize: 12, color: 'var(--ink-3)', margin: '8px 0 0' }}>
              Erinnert zu dieser Zeit daran, den Tag zu bestätigen. Leer lassen schaltet es ab.
              Wirkt im Kalender erst beim nächsten Abgleich.
            </p>
          </>
        ) : (
          <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: 0 }}>
            Dafür musst du angemeldet sein und die Edge Function <code className="mono">calendar-feed</code> deployed
            haben. Ohne Konto bleibt der einmalige Export.
          </p>
        )}
      </div>
    </Sheet>
  )
}

function CatalogPicker({ onClose }: { onClose: () => void }) {
  const { state } = useStore()
  const [q, setQ] = useState('')
  const taken = new Set(state.reminders.map((r) => r.presetId).filter(Boolean) as string[])

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (!needle) return CATALOG_BY_CATEGORY
    return CATALOG_BY_CATEGORY.map((g) => ({
      category: g.category,
      items: g.items.filter((p) => (p.title + ' ' + p.category + ' ' + (p.note ?? '')).toLowerCase().includes(needle)),
    })).filter((g) => g.items.length)
  }, [q])

  /** Ein Tipp uebernimmt, der naechste bestellt wieder ab. */
  function toggle(p: Preset) {
    if (taken.has(p.id)) {
      update((d) => { d.reminders = d.reminders.filter((r) => r.presetId !== p.id) })
      toast(`„${p.title}" abbestellt`)
    } else {
      update((d) => { d.reminders.push(fromPreset(p)) })
      toast(`„${p.title}" übernommen`)
    }
  }

  function addAll(items: Preset[]) {
    const fresh = items.filter((p) => !taken.has(p.id))
    if (!fresh.length) return
    update((d) => { for (const p of fresh) d.reminders.push(fromPreset(p)) })
    toast(`${fresh.length} übernommen`)
  }

  return (
    <Sheet
      title="Das Regal"
      wide
      onClose={onClose}
      footer={
        <>
          <span style={{ marginRight: 'auto', fontSize: 12.5, color: 'var(--ink-3)' }}>
            {CATALOG.length} Einträge · nochmal tippen bestellt wieder ab
          </span>
          <button className="btn btn--primary" onClick={onClose}>Fertig</button>
        </>
      }
    >
      <input
        className="input" type="search"
        placeholder="Suchen — Zahnarzt, TÜV, Semesterbeitrag …"
        value={q} onChange={(e) => setQ(e.target.value)}
        autoFocus={autoFocusUnlessTouch} {...noAutofill}
      />

      {groups.map((g) => (
        <section key={g.category}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginBottom: 10 }}>
            <h4 style={{ margin: 0, fontFamily: 'var(--display)', fontWeight: 400, fontSize: 19 }}>{g.category}</h4>
            <button className="btn btn--quiet btn--sm" onClick={() => addAll(g.items)}>alle</button>
          </div>
          <div className="cat-grid">
            {g.items.map((p) => (
              <button
                key={p.id}
                className={'cat-row' + (taken.has(p.id) ? ' cat-row--added' : '')}
                onClick={() => toggle(p)}
                title={taken.has(p.id) ? 'Abbestellen' : 'Übernehmen'}
              >
                <div style={{ minWidth: 0 }}>
                  <div className="cat-row-title">{p.title}</div>
                  <div className="cat-row-sub">{cadenceLabel(p.cadence)}{p.note ? ` · ${p.note}` : ''}</div>
                </div>
                <span className="cat-plus">{taken.has(p.id) ? <Check /> : '+'}</span>
              </button>
            ))}
          </div>
        </section>
      ))}

      {groups.length === 0 && <div className="empty"><strong>Nichts gefunden.</strong>Leg es einfach selbst an.</div>}
    </Sheet>
  )
}

/** Kurze Rhythmen starten heute, lange erst nach einem Intervall — sonst ist am Tag 1 alles rot. */
function fromPreset(p: Preset): Reminder {
  const inDays =
    p.cadence.type === 'once'
      ? 0
      : p.cadence.unit === 'day' ? p.cadence.n
      : p.cadence.unit === 'week' ? p.cadence.n * 7
      : p.cadence.unit === 'month' ? p.cadence.n * 30
      : p.cadence.n * 365
  const due = inDays <= 92 ? today() : advance(today(), p.cadence)
  return {
    id: uid(),
    title: p.title,
    category: p.category,
    cadence: p.cadence.type === 'once' ? { type: 'once', on: due } : p.cadence,
    due,
    lead: p.lead,
    notes: p.note,
    createdAt: new Date().toISOString(),
    presetId: p.id,
  }
}

/* ---------------------------------------------------------------- */

const UNITS: { u: 'day' | 'week' | 'month' | 'year'; label: string }[] = [
  { u: 'day', label: 'Tage' },
  { u: 'week', label: 'Wochen' },
  { u: 'month', label: 'Monate' },
  { u: 'year', label: 'Jahre' },
]

function ReminderEditor({ reminder, onClose }: { reminder: Reminder | null; onClose: () => void }) {
  const { state } = useStore()
  // Erst die Kategorien des Regals in ihrer Reihenfolge — die ist nach
  // Lebensbereichen sortiert, nicht alphabetisch —, dann alles, was nur in
  // eigenen Eintraegen vorkommt.
  const mine = new Set(state.reminders.map((r) => r.category))
  const known: string[] = [...CATEGORIES]
  const extra = [...mine].filter((c) => !known.includes(c)).sort((a, b) => a.localeCompare(b, 'de'))
  const allCategories = [...known, ...extra, 'Sonstiges'].filter((c, i, a) => a.indexOf(c) === i)
  const counts = state.reminders.reduce<Record<string, number>>((acc, r) => {
    acc[r.category] = (acc[r.category] ?? 0) + 1
    return acc
  }, {})

  const [title, setTitle] = useState(reminder?.title ?? '')
  const [category, setCategory] = useState(reminder?.category ?? '')
  const [repeats, setRepeats] = useState(reminder ? reminder.cadence.type === 'every' : true)
  const [n, setN] = useState(reminder?.cadence.type === 'every' ? String(reminder.cadence.n) : '1')
  const [unit, setUnit] = useState<'day' | 'week' | 'month' | 'year'>(reminder?.cadence.type === 'every' ? reminder.cadence.unit : 'year')
  const [due, setDue] = useState(reminder?.due ?? today())
  const [lead, setLead] = useState(String(reminder?.lead ?? 14))
  const [notes, setNotes] = useState(reminder?.notes ?? '')

  const save = () => {
    if (!title.trim()) return
    const cat = category.trim() || 'Sonstiges'
    const cadence: Cadence = repeats
      ? { type: 'every', n: Math.max(1, Number(n) || 1), unit }
      : { type: 'once', on: due }
    update((d) => {
      if (reminder) {
        const i = d.reminders.findIndex((r) => r.id === reminder.id)
        if (i >= 0) d.reminders[i] = { ...d.reminders[i], title: title.trim(), category: cat, cadence, due, lead: Number(lead) || 0, notes: notes.trim() || undefined, done: repeats ? false : d.reminders[i].done }
      } else {
        d.reminders.push({
          id: uid(), title: title.trim(), category: cat, cadence, due,
          lead: Number(lead) || 0, notes: notes.trim() || undefined,
          createdAt: new Date().toISOString(),
        })
      }
    })
    onClose()
  }

  const remove = () => {
    if (!reminder) return
    update((d) => { d.reminders = d.reminders.filter((r) => r.id !== reminder.id) })
    onClose()
  }

  return (
    <Sheet
      title={reminder ? 'Bearbeiten' : 'Neuer Eintrag'}
      onClose={onClose}
      footer={
        <>
          {reminder && <button className="btn btn--quiet btn--danger" onClick={remove} style={{ marginRight: 'auto' }}><Trash /> Löschen</button>}
          <button className="btn btn--ghost" onClick={onClose}>Abbrechen</button>
          <button className="btn btn--primary" onClick={save} disabled={!title.trim()}>Speichern</button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="r-title">Was</label>
        <input
          id="r-title" name="reminder-title" className="input"
          value={title} onChange={(e) => setTitle(e.target.value)}
          placeholder="z.B. Semesterbeitrag überweisen"
          autoFocus={autoFocusUnlessTouch} {...noAutofill}
        />
      </div>

      <div className="field">
        <label htmlFor="r-cat">Kategorie</label>
        <CategoryPicker
          value={category}
          onChange={setCategory}
          options={allCategories}
          counts={counts}
        />
      </div>

      <div className="field">
        <label>Rhythmus</label>
        <div className="choice" style={{ marginBottom: repeats ? 10 : 0 }}>
          <button aria-pressed={repeats} onClick={() => setRepeats(true)}>Wiederholt sich</button>
          <button aria-pressed={!repeats} onClick={() => setRepeats(false)}>Einmalig</button>
        </div>
        {repeats && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 13.5, color: 'var(--ink-2)' }}>alle</span>
            <input className="input mono" style={{ width: 72 }} type="number" min={1} value={n} onChange={(e) => setN(e.target.value)} />
            <div className="choice">
              {UNITS.map(({ u, label }) => (
                <button key={u} aria-pressed={unit === u} onClick={() => setUnit(u)}>{label}</button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div style={{ display: 'flex', gap: 16 }}>
        <div className="field" style={{ flex: 1 }}>
          <label htmlFor="r-due">Nächster Termin</label>
          <input id="r-due" className="input mono" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </div>
        <div className="field" style={{ flex: 1 }}>
          <label htmlFor="r-lead">Vorwarnung in Tagen</label>
          <input id="r-lead" className="input mono" type="number" min={0} value={lead} onChange={(e) => setLead(e.target.value)} />
        </div>
      </div>

      <div className="field">
        <label htmlFor="r-notes">Notiz</label>
        <input id="r-notes" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="optional" />
      </div>
    </Sheet>
  )
}
