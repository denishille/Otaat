import type { AppState, CheckDef } from './types'
import { addDays, checkerToday } from './dates'
import { activeChecks, countedValues, endKey, timeKey } from './scoring'
import { clockMinutes, dayMinutes, numeric, spearman } from './insights'
import { HIDDEN_MEASURES } from '../data/measured'
import { dauer } from './stats'

/* Was im Dashboard als Linie gezeichnet werden kann.
   -----------------------------------------------------------------------
   Dieselbe Umrechnung wie in der Zusammenhangs-Suche (`numeric`) und
   dieselbe Quelle wie im Checker (`countedValues`) — sonst zeigt der Graph
   eine andere Zahl als die Kachel daneben, und eine davon ist falsch. */

export interface Param {
  /** Schluessel im Tag, oder `<id>@time` / `<id>@end` fuer die Uhrzeiten. */
  id: string
  name: string
  unit?: string
  /** Niedriger ist besser. */
  inverse: boolean
  /** Ab wo es gut ist, wenn es dafuer eine Zahl gibt. */
  target?: number
  /** Woher die Zahl kommt — fuer die Gruppierung im Waehler. */
  gruppe: 'eigen' | 'ring' | 'essen'
  /** Wie der Wert gelesen wird: als Zahl, Dauer, Uhrzeit oder Anteil. */
  art: 'zahl' | 'dauer' | 'uhrzeit' | 'anteil'
  def?: CheckDef
}

const HIDDEN_NAMEN = new Map(HIDDEN_MEASURES.map((f) => [f.key, f]))

/** Ring oder Essen — fuer die Ueberschriften im Waehler. */
function gruppeVon(id: string, def?: CheckDef): Param['gruppe'] {
  if (id.startsWith('oura_') || def?.source === 'oura') return 'ring'
  if (id.startsWith('brudi_') || def?.source === 'brudi') return 'essen'
  return 'eigen'
}

/**
 * Alles, was sich zeichnen laesst.
 *
 * Die eigenen Rubriken, die Uhrzeiten neben einem Wert als eigene Groessen,
 * und die gemessenen Werte ohne Karte — HRV, Ruhepuls, Magnesium. Gerade die
 * will man hier sehen koennen: sie stehen auf keiner Kachel, liegen aber im
 * Tag und sind oft das Interessanteste am Bestand.
 *
 * Draussen bleibt, wozu es keine Zahl gibt (Notizen, Einfachauswahl) und
 * wozu im Fenster nichts steht — ein Waehler voller leerer Zeilen ist keine
 * Auswahl.
 */
export function availableParams(s: AppState, fenster = 180): Param[] {
  const out: Param[] = []

  for (const def of activeChecks(s)) {
    if (def.kind === 'text' || def.kind === 'choice') continue
    out.push({
      id: def.id,
      name: def.name,
      unit: def.unit,
      inverse: !!def.inverse,
      target: def.target,
      gruppe: gruppeVon(def.id, def),
      art: def.asDuration ? 'dauer' : def.kind === 'bool' || def.kind === 'multi' ? 'anteil' : 'zahl',
      def,
    })
    // Die Uhrzeiten liegen neben dem Wert und sind eigene Groessen: wann man
    // ins Bett geht, ist eine andere Frage als wie lange man schlaeft.
    if (def.withTime) {
      out.push({ id: timeKey(def.id), name: `${def.name}: ab`, inverse: false, gruppe: gruppeVon(def.id, def), art: 'uhrzeit', def })
      out.push({ id: endKey(def.id), name: `${def.name}: bis`, inverse: false, gruppe: gruppeVon(def.id, def), art: 'uhrzeit', def })
    }
  }

  for (const f of HIDDEN_MEASURES) {
    out.push({
      id: f.key, name: f.name, unit: f.unit, inverse: false,
      gruppe: gruppeVon(f.key), art: 'zahl',
    })
  }

  // Nur was im Fenster ueberhaupt Zahlen hat.
  const bis = checkerToday()
  return out.filter((p) => {
    let n = 0
    for (let i = 0; i < fenster && n < 2; i++) {
      if (wertAn(s, p, addDays(bis, -i)) !== null) n++
    }
    return n >= 2
  })
}

/** Der Wert eines Parameters an einem Tag, oder null. */
function wertAn(s: AppState, p: Param, datum: string): number | null {
  const werte = countedValues(s, datum)
  if (p.art === 'uhrzeit') {
    // Die Bettzeit geht ueber Mitternacht, das Aufstehen nicht — zwei
    // verschiedene Umrechnungen, sonst laege 01:30 vor 23:15.
    const roh = werte[p.id]
    return p.id.endsWith('@time') ? clockMinutes(roh) : dayMinutes(roh)
  }
  if (p.def && !HIDDEN_NAMEN.has(p.id)) return numeric(p.def, werte[p.id])
  const v = werte[p.id]
  return typeof v === 'number' ? v : null
}

export interface Reihe {
  param: Param
  /** Ein Eintrag je Tag im Fenster, aelteste zuerst. */
  werte: (number | null)[]
  min: number
  max: number
  /** Wie viele Tage ueberhaupt eine Zahl haben. */
  n: number
}

/** Die Tage des Fensters, aelteste zuerst. */
export function fensterTage(tage: number, bis = checkerToday()): string[] {
  const out: string[] = []
  for (let i = tage - 1; i >= 0; i--) out.push(addDays(bis, -i))
  return out
}

export function reihe(s: AppState, p: Param, tage: string[]): Reihe {
  const werte = tage.map((d) => wertAn(s, p, d))
  const da = werte.filter((v): v is number => v !== null)
  return {
    param: p,
    werte,
    min: da.length ? Math.min(...da) : 0,
    max: da.length ? Math.max(...da) : 1,
    n: da.length,
  }
}

/**
 * Wie gut ein Wert ist, von 0 (schlecht) bis 1 (gut).
 *
 * **Der Zielwert ist der Massstab, wo es einen gibt.** Beim Schlaf steht das
 * Ziel auf acht Stunden: acht und mehr sind gruen, und wie rot vier Stunden
 * sind, haengt daran, wie weit der schlechteste Tag im Fenster darunter lag.
 * Das ist die Frage, die hinter der Einfaerbung steht — nicht "besser als
 * sonst", sondern "gut oder schlecht".
 *
 * Ohne Ziel bleibt nur der eigene Bestand: der Rang im Fenster. Dasselbe,
 * wenn das Ziel ausserhalb der Spanne liegt (ein Ziel von 10 bei einer
 * Zehnerskala faerbt sonst jeden Tag gruen).
 *
 * `inverse` dreht beides um — weniger Alkohol ist besser.
 */
export function guete(r: Reihe, v: number): number {
  const { target, inverse } = r.param
  if (target !== undefined) {
    const spanne = inverse ? r.max - target : target - r.min
    if (spanne > 0) {
      const g = inverse ? (target + spanne - v) / spanne : (v - (target - spanne)) / spanne
      return Math.max(0, Math.min(1, g))
    }
  }
  // Rang im Fenster. Bindungen zaehlen halb, sonst kaeme ein Tag, der acht
  // weitere wie ihn hat, je nach Reihenfolge auf 0 oder auf 1.
  const da = r.werte.filter((x): x is number => x !== null)
  if (da.length < 2) return 0.5
  let kleiner = 0
  let gleich = 0
  for (const x of da) {
    if (x < v) kleiner++
    else if (x === v) gleich++
  }
  const rang = (kleiner + gleich / 2) / da.length
  return inverse ? 1 - rang : rang
}

/** "7 h 43 min", "23:15", "1.720 kcal", "60 %" */
export function zeigeWert(p: Param, v: number | null): string {
  if (v === null) return '–'
  switch (p.art) {
    case 'dauer':
      return dauer(v)
    case 'uhrzeit': {
      // Die Bettzeit liegt ab Mittag gezaehlt vor; zurueck auf die Uhr.
      const min = p.id.endsWith('@time') ? (v + 720) % 1440 : v
      return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.round(min % 60)).padStart(2, '0')}`
    }
    case 'anteil':
      return v >= 0.5 ? 'ja' : 'nein'
    default: {
      const z = Math.abs(v) >= 100 ? Math.round(v).toLocaleString('de-DE') : String(Math.round(v * 10) / 10)
      return p.unit ? `${z} ${p.unit}` : z
    }
  }
}

/**
 * Kurz fuer die Achse: "7:43" statt "7 h 43 min".
 *
 * Links neben dem Graphen ist auf einem Handy kein Platz fuer Fliesstext —
 * mit der langen Schreibweise stand dort "h 30 min", weil der Anfang
 * abgeschnitten war. Im Verlauf und in der Legende bleibt es ausgeschrieben,
 * dort ist Platz und dort liest man es als Satz.
 */
export function achsenWert(p: Param, v: number): string {
  switch (p.art) {
    case 'dauer': {
      const min = Math.round(v * 60)
      return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`
    }
    case 'uhrzeit':
      return zeigeWert(p, v)
    case 'anteil':
      return v >= 0.5 ? 'ja' : 'nein'
    default: {
      if (Math.abs(v) >= 10000) return `${Math.round(v / 1000)}k`
      if (Math.abs(v) >= 100) return Math.round(v).toLocaleString('de-DE')
      return String(Math.round(v * 10) / 10)
    }
  }
}

/**
 * Achsenmarken auf runden Zahlen.
 *
 * Gleichmaessig ueber die Spanne geteilt kamen Marken wie "8 h 8 min"
 * heraus — richtig gerechnet und trotzdem unlesbar. Gesucht wird deshalb
 * eine Schrittweite aus 1, 2, 2,5 oder 5 mal einer Zehnerpotenz, und die
 * Spanne wird darauf aufgerundet. Dann steht da 6:00, 7:00, 8:00.
 */
export function niceTicks(min: number, max: number, wunsch = 4): { ticks: number[]; lo: number; hi: number } {
  if (!(max > min)) return { ticks: [min], lo: min - 0.5, hi: min + 0.5 }
  const roh = (max - min) / Math.max(1, wunsch - 1)
  const pot = Math.pow(10, Math.floor(Math.log10(roh)))
  const schritt = [1, 2, 2.5, 5, 10].map((f) => f * pot).find((s) => s >= roh) ?? 10 * pot
  const lo = Math.floor(min / schritt) * schritt
  const hi = Math.ceil(max / schritt) * schritt
  const ticks: number[] = []
  // Rundungsreste aufraeumen, sonst steht da 6.999999999999999.
  for (let v = lo; v <= hi + schritt / 1000; v += schritt) {
    ticks.push(Math.round(v / schritt) * schritt)
  }
  return { ticks, lo, hi }
}

/* ------------------------------------------------------------------ */
/* Auspraegung: was die Haupt-KPI bei welchem Nebenwert macht           */
/* ------------------------------------------------------------------ */

/** So viele Tage muss eine Stufe tragen, sonst steht sie nicht da. */
const MIN_STUFE = 3

export interface Stufe {
  label: string
  n: number
  /** Schnitt der Haupt-KPI an diesen Tagen. */
  schnitt: number
}

/**
 * Die Haupt-KPI, aufgeteilt nach den Werten einer Nebengroesse.
 *
 * "Energie an Tagen unter Menschen gegen Energie allein", und bei einer Zahl
 * statt eines Hakens dasselbe in Stufen: Energie bei sechs, sieben, acht
 * Stunden Schlaf. Der Graph zeigt den Verlauf, aber nicht, ob sich das
 * ueberhaupt in einer Zahl niederschlaegt — das steht hier.
 *
 * Gezaehlt werden nur Tage, an denen **beide** einen Wert haben, und eine
 * Stufe muss mindestens drei davon tragen. Zwei Tage sind kein Durchschnitt,
 * sondern zwei Tage — und standen als Zeile genauso breit da wie eine aus
 * neunzehn.
 *
 * Das ist eine Aufteilung, keine Ursache: wer wenig schlaeft, hat oft auch
 * den Abend davor anders verbracht.
 */
/**
 * Wie die Nebengroesse zeitlich zur Haupt-KPI steht.
 *
 *   0  — selber Tag
 *   1..3 — so viele Tage davor
 *   -3 / -7 — der Schnitt der letzten drei bzw. sieben Tage davor
 *
 * Negativ heisst Zeitraum statt Tag: nicht "was war am Dienstag", sondern
 * "wie war die Woche davor". Zwei Fragen, die selten dieselbe Antwort haben —
 * ein Glas Wein von gestern ist etwas anderes als eine Woche mit Wein.
 */
export type Versatz = 0 | 1 | 2 | 3 | -3 | -7

export const VERSATZ_WAHL: { wert: Versatz; kurz: string; lang: string }[] = [
  { wert: 0, kurz: 'selber Tag', lang: 'am selben Tag' },
  { wert: 1, kurz: 'Vortag', lang: 'am Tag davor' },
  { wert: 2, kurz: '2 Tage', lang: '2 Tage davor' },
  { wert: 3, kurz: '3 Tage', lang: '3 Tage davor' },
  { wert: -3, kurz: 'Ø 3 Tage', lang: 'im Schnitt der 3 Tage davor' },
  { wert: -7, kurz: 'Ø Woche', lang: 'im Schnitt der Woche davor' },
]

/**
 * Die Nebenreihe so ausgerichtet, dass sie auf denselben Tagen liegt wie die
 * Haupt-KPI — verschoben, oder als Schnitt des Zeitraums davor.
 *
 * Ein Zeitraum braucht mindestens die Haelfte seiner Tage, sonst ist der
 * Schnitt eine Behauptung ueber Tage, die gar nicht erfasst sind.
 */
export function ausgerichtet(neben: Reihe, versatz: Versatz): (number | null)[] {
  if (versatz === 0) return neben.werte
  if (versatz > 0) {
    return neben.werte.map((_, i) => (i - versatz >= 0 ? neben.werte[i - versatz] : null))
  }
  const fenster = -versatz
  return neben.werte.map((_, i) => {
    let summe = 0
    let n = 0
    for (let k = i - fenster; k < i; k++) {
      const v = k >= 0 ? neben.werte[k] : null
      if (v !== null) { summe += v; n++ }
    }
    return n >= Math.ceil(fenster / 2) ? summe / n : null
  })
}

/**
 * Rangkorrelation zwischen der Haupt-KPI und einer ausgerichteten Nebenreihe.
 *
 * **Das ist etwas anderes als der Zusammenhang-Finder.** Dort laufen tausend
 * Tests, und ohne Korrektur fuer Mehrfachvergleiche waere jedes Ergebnis
 * wertlos. Hier hat man ein Paar und einen Versatz ausgesucht und fragt nach
 * genau dem — eine Zahl zu einer Frage, keine Suche. Deshalb steht sie hier
 * ohne Korrektur, und deshalb steht `n` daneben.
 */
export function verzug(haupt: Reihe, neben: Reihe, versatz: Versatz): { r: number; n: number } | null {
  const aus = ausgerichtet(neben, versatz)
  const xs: number[] = []
  const ys: number[] = []
  aus.forEach((x, i) => {
    const y = haupt.werte[i]
    if (x === null || y === null) return
    xs.push(x)
    ys.push(y)
  })
  if (xs.length < 8) return null
  const r = spearman(xs, ys)
  return r === null ? null : { r, n: xs.length }
}

export function auspraegung(haupt: Reihe, neben: Reihe, versatz: Versatz = 0): Stufe[] {
  const aus = ausgerichtet(neben, versatz)
  const paare: { x: number; y: number }[] = []
  aus.forEach((x, i) => {
    const y = haupt.werte[i]
    if (x === null || y === null) return
    paare.push({ x, y })
  })
  if (paare.length < 4) return []

  const koerbe = new Map<number, { summe: number; n: number }>()
  // Der Schnitt eines Zeitraums ist kein Haken mehr: aus "Sauna ja/nein" wird
  // "an zwei von sieben Tagen". Dann braucht es Stufen statt zwei Zeilen.
  const flagge = neben.param.art === 'anteil' && versatz >= 0
  // Bei Zahlen: Stufen auf runden Schritten, etwa fuenf Stueck. Bei Haken
  // gibt es nur ja und nein.
  const schritt = flagge ? 1 : stufenSchritt(neben.min, neben.max)
  for (const p of paare) {
    const k = flagge ? (p.x >= 0.5 ? 1 : 0) : Math.round(p.x / schritt) * schritt
    const e = koerbe.get(k) ?? { summe: 0, n: 0 }
    e.summe += p.y
    e.n++
    koerbe.set(k, e)
  }

  return [...koerbe.entries()]
    .filter(([, e]) => e.n >= MIN_STUFE)
    .sort((a, b) => a[0] - b[0])
    .map(([k, e]) => ({
      label: flagge ? (k ? 'ja' : 'nein') : zeigeWert(neben.param, k),
      n: e.n,
      schnitt: e.summe / e.n,
    }))
}

/** Eine runde Stufenbreite, die die Spanne in etwa fuenf Teile legt. */
function stufenSchritt(min: number, max: number): number {
  const roh = (max - min) / 5
  if (!(roh > 0)) return 1
  const pot = Math.pow(10, Math.floor(Math.log10(roh)))
  return [1, 2, 2.5, 5, 10].map((f) => f * pot).find((s) => s >= roh) ?? 10 * pot
}

/**
 * Ein Durchschnitt, lesbar gemacht.
 *
 * Bei einem Haken ist der Schnitt ein Anteil — "ja" waere dafuer das falsche
 * Wort, 0,4 heisst an zwei von fuenf Tagen.
 */
export function zeigeSchnitt(p: Param, v: number): string {
  return p.art === 'anteil' ? `${Math.round(v * 100)} %` : zeigeWert(p, v)
}
