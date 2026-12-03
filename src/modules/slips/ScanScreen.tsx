import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { errorText, money, todayISO } from '../../lib/format'
import { Info } from '../../components/Info'
import { LimitWarning, useWeekSpending } from '../budget/limitWarning'
import { matchCategory, type Rule } from '../rules/matchCategory'
import { listRules } from '../rules/rulesService'
import { addSlipTransaction, listCategories, slipAlreadyAdded } from '../transactions/transactionService'
import type { Category } from '../transactions/types'
import { readSlip, type SlipDraft } from './readSlip'

// One picked slip, from reading through to saving. Every field is editable.
interface Item {
  key: string
  file: File
  preview: string
  status: 'waiting' | 'reading' | 'ready' | 'failed'
  draft: SlipDraft | null
  error: string | null
  duplicate: 'saved' | 'batch' | null // already in the database, or twice in this batch
  include: boolean
  amount: string
  date: string
  categoryId: string
  note: string
  pickedByHand: boolean
}

let nextKey = 0

export function ScanScreen() {
  const [items, setItems] = useState<Item[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [rules, setRules] = useState<Rule[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saves, setSaves] = useState(0)
  const spending = useWeekSpending(saves)
  const reading = useRef(false)

  useEffect(() => {
    Promise.all([listCategories(), listRules()])
      .then(([cats, rs]) => {
        setCategories(cats)
        setRules(rs)
      })
      .catch((err) => setError(errorText(err, 'Could not load categories')))
  }, [])

  // Free the image previews when leaving the screen.
  const itemsRef = useRef(items)
  itemsRef.current = items
  useEffect(() => () => itemsRef.current.forEach((i) => URL.revokeObjectURL(i.preview)), [])

  // Keyword rules: your note is checked first, then the words on the slip itself.
  const suggest = (noteText: string, slipText: string) => matchCategory(noteText, rules) ?? matchCategory(slipText, rules) ?? ''

  const update = (key: string, changes: Partial<Item>) =>
    setItems((list) => list.map((i) => (i.key === key ? { ...i, ...changes } : i)))

  // Read slips one at a time (the reader handles one image at a time).
  useEffect(() => {
    const next = items.find((i) => i.status === 'waiting')
    if (!next || reading.current) return
    reading.current = true
    update(next.key, { status: 'reading' })
    ;(async () => {
      try {
        const draft = await readSlip(next.file, todayISO())
        const inDatabase = draft.dedupeKey ? await slipAlreadyAdded(draft.dedupeKey) : false
        setItems((list) => {
          const twiceInBatch = draft.dedupeKey !== null && list.some((i) => i.key !== next.key && i.draft?.dedupeKey === draft.dedupeKey)
          const duplicate = inDatabase ? 'saved' : twiceInBatch ? 'batch' : null
          return list.map((i) =>
            i.key !== next.key
              ? i
              : {
                  ...i,
                  status: 'ready',
                  draft,
                  duplicate,
                  include: duplicate === null,
                  amount: draft.amount === null ? '' : String(draft.amount),
                  date: draft.date ?? todayISO(),
                  note: draft.memo ?? '', // start from the memo written on the slip, if there is one
                  categoryId: suggest(draft.memo ?? '', draft.text),
                },
          )
        })
      } catch (err) {
        update(next.key, { status: 'failed', error: errorText(err, 'Could not read that image'), include: false })
      } finally {
        reading.current = false
        setItems((list) => [...list]) // wake this effect for the next waiting slip
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])]
    e.target.value = '' // so the same files can be picked again
    if (files.length === 0) return
    setMessage(null)
    setError(null)
    const added: Item[] = files.map((file) => ({
      key: String(nextKey++),
      file,
      preview: URL.createObjectURL(file),
      status: 'waiting',
      draft: null,
      error: null,
      duplicate: null,
      include: false,
      amount: '',
      date: todayISO(),
      categoryId: '',
      note: '',
      pickedByHand: false,
    }))
    setItems((list) => [...list, ...added])
  }

  function remove(key: string) {
    const item = items.find((i) => i.key === key)
    if (item) URL.revokeObjectURL(item.preview)
    setItems((list) => list.filter((i) => i.key !== key))
  }

  function clearAll() {
    items.forEach((i) => URL.revokeObjectURL(i.preview))
    setItems([])
  }

  const toSave = items.filter((i) => i.status === 'ready' && i.include)
  const stillReading = items.filter((i) => i.status === 'waiting' || i.status === 'reading').length
  const invalid = toSave.filter((i) => !(Number(i.amount) > 0) || !i.date)

  async function saveAll() {
    if (invalid.length > 0) {
      setError('Every ticked slip needs an amount and a date.')
      return
    }
    setSaving(true)
    setError(null)
    let saved = 0
    for (const item of toSave) {
      try {
        await addSlipTransaction(
          { type: 'expense', amount: Number(item.amount), date: item.date, category_id: item.categoryId || null, note: item.note.trim() || null },
          item.draft!.dedupeKey,
        )
        saved++
        URL.revokeObjectURL(item.preview)
        setItems((list) => list.filter((i) => i.key !== item.key))
      } catch (err) {
        update(item.key, { error: errorText(err, 'Could not save') })
      }
    }
    setSaving(false)
    setSaves((n) => n + 1)
    const failed = toSave.length - saved
    setMessage(
      `Saved ${saved} ${saved === 1 ? 'slip' : 'slips'}.` + (failed > 0 ? ` ${failed} could not be saved; see the slips below.` : ''),
    )
  }

  const picker = (label: string, className: string) => (
    <label className={`${className} file`}>
      {label}
      <input className="visually-hidden" type="file" accept="image/*" multiple onChange={pick} />
    </label>
  )

  // Running totals, so warnings account for earlier slips in the same batch.
  let batchTotal = 0
  const categoryTotals = new Map<string, number>()

  return (
    <div className="stack narrow">
      <h2>
        Scan slips
        <Info>
          Pick one slip or many at once. Images are read on this device and never uploaded. Works with SCB, Kasikorn (K PLUS
          and MAKE), Bangkok Bank and TrueMoney slips; you check everything before it saves.
        </Info>
      </h2>

      {items.length === 0 ? (
        <div className="card">
          {message && <p className="note">{message}</p>}
          <p>Pick slip screenshots or take a photo. You can choose several at once.</p>
          {error && <p className="error">{error}</p>}
          {picker('Choose slips', 'primary')}
        </div>
      ) : (
        <>
          <div className="card">
            {message && <p className="note">{message}</p>}
            <p>
              {stillReading > 0
                ? `Reading slip ${items.length - stillReading + 1} of ${items.length} on this device…`
                : `${items.length} ${items.length === 1 ? 'slip' : 'slips'} read. Check them, then save.`}
            </p>
            {stillReading > 0 && <p className="muted small">The first slip takes longer while the reader loads.</p>}
            <div className="row">
              {picker('+ Add more', 'ghost')}
              <button className="ghost inline" onClick={clearAll} disabled={saving}>
                Clear all
              </button>
            </div>
          </div>

          {items.map((item, index) => {
            const amount = Number(item.amount) || 0
            const counts = item.status === 'ready' && item.include
            const categoryBefore = categoryTotals.get(item.categoryId) ?? 0
            const batchBefore = batchTotal
            if (counts) {
              batchTotal += amount
              categoryTotals.set(item.categoryId, categoryBefore + amount)
            }
            const draft = item.draft
            return (
              <div className={`card slip-item ${counts ? '' : 'skipped'}`} key={item.key}>
                <div className="slip-head">
                  <img src={item.preview} alt={`Slip ${index + 1}`} />
                  <div>
                    <b>Slip {index + 1}</b>
                    <p className="muted small">
                      {item.status === 'waiting' && 'Waiting…'}
                      {item.status === 'reading' && 'Reading…'}
                      {item.status === 'failed' && 'Could not read this image'}
                      {item.status === 'ready' &&
                        `${draft!.bank ?? 'Bank not recognised'} · ${
                          !draft!.dedupeKey ? 'no QR or ID, duplicates not checked' : draft!.dedupeKey.startsWith('TXT:') ? 'checked by transaction ID' : 'QR read'
                        }`}
                    </p>
                  </div>
                  {item.status === 'ready' && (
                    <label className="include">
                      <input type="checkbox" checked={item.include} onChange={(e) => update(item.key, { include: e.target.checked })} />
                      Save
                    </label>
                  )}
                  <button className="link" aria-label={`Remove slip ${index + 1}`} onClick={() => remove(item.key)} disabled={saving}>
                    ✕
                  </button>
                </div>

                {item.duplicate === 'saved' && <p className="note">Already added before. Saving it again will be refused.</p>}
                {item.duplicate === 'batch' && <p className="note">Same slip as one above, so it's unticked.</p>}
                {item.status === 'ready' && draft!.amount === null && <p className="note">Could not read the amount. Type it in.</p>}
                {item.status === 'ready' && draft!.date === null && <p className="note">Could not read the date, so today is filled in.</p>}
                {item.error && <p className="error">{item.error}</p>}

                {item.status === 'ready' && (
                  <div className="slip-fields">
                    <label>
                      Amount (THB)
                      <input value={item.amount} onChange={(e) => update(item.key, { amount: e.target.value })} type="number" inputMode="decimal" min="0" step="0.01" />
                    </label>
                    <label>
                      Date
                      <input value={item.date} onChange={(e) => update(item.key, { date: e.target.value })} type="date" max={todayISO()} />
                    </label>
                    <label>
                      Category
                      <select value={item.categoryId} onChange={(e) => update(item.key, { categoryId: e.target.value, pickedByHand: true })}>
                        <option value="">Uncategorised</option>
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Note
                      <input
                        value={item.note}
                        placeholder="Optional, for yourself"
                        onChange={(e) =>
                          update(item.key, {
                            note: e.target.value,
                            ...(item.pickedByHand ? {} : { categoryId: suggest(e.target.value, draft!.text) }),
                          })
                        }
                      />
                    </label>
                  </div>
                )}

                {counts && (
                  <LimitWarning
                    spending={spending}
                    category={categories.find((c) => c.id === item.categoryId)}
                    amount={categoryBefore + amount}
                    dailyAmount={batchBefore + amount}
                    date={item.date}
                  />
                )}
              </div>
            )
          })}

          <div className="card save-bar">
            {error && <p className="error">{error}</p>}
            <button className="primary" disabled={saving || toSave.length === 0} onClick={saveAll}>
              {saving
                ? 'Saving…'
                : toSave.length === 0
                  ? 'Nothing ticked to save'
                  : `Save ${toSave.length} ${toSave.length === 1 ? 'slip' : 'slips'} · ${money(toSave.reduce((s, i) => s + (Number(i.amount) || 0), 0))}`}
            </button>
            {stillReading > 0 && <p className="muted small">You can save the slips already read while the rest finish.</p>}
          </div>
        </>
      )}
    </div>
  )
}
